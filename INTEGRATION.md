# INTEGRATION.md

How Amana connects to Stellar and the outside world.

## 1. Networks and endpoints

Confirm against the current Stellar docs.

| Item | Testnet |
|---|---|
| Soroban RPC | https://soroban-testnet.stellar.org |
| Horizon | https://horizon-testnet.stellar.org |
| Network passphrase | `Test SDF Network ; September 2015` |
| Friendbot | https://friendbot.stellar.org |

## 2. Environment variables

```
# .env.example
STELLAR_NETWORK=testnet
RPC_URL=https://soroban-testnet.stellar.org
HORIZON_URL=https://horizon-testnet.stellar.org
NETWORK_PASSPHRASE="Test SDF Network ; September 2015"
TOKEN_ID=                 # settlement token (SAC of mock USDC)
VAULT_WASM_HASH=
RELAYER_SECRET=           # server only, never NEXT_PUBLIC_
ANCHOR_HOME_DOMAIN=testanchor.stellar.org
DATABASE_URL=             # Postgres connection string (Neon, Supabase, or local)
ANCHOR_MODE=mock          # mock (default) or real
```

Public (exposed to the browser): `NEXT_PUBLIC_RPC_URL`, `NEXT_PUBLIC_TOKEN_ID`,
`NEXT_PUBLIC_NETWORK_PASSPHRASE`. The UI and the API are one Next.js project, so
the browser calls the API at the same origin (`/api/...`) and needs no API URL.
On Vercel, set these in the project settings; locally, `web/next.config.js` loads
the repo-root `.env`.

## 3. Assets for the demo

- **Settlement asset:** your own `MUSDC`, issued by an admin account and wrapped
  with `stellar contract asset deploy`. Swapping to real USDC later is a config change.
- **Source asset for path payments:** issue a second test asset (for example
  `GBPT`) and create a small DEX offer or liquidity pool between `GBPT` and
  `MUSDC` so path payments have a route. Without liquidity, the path payment
  will fail, so seed this in the deploy script.

## 4. Deploying a vault per recipient

```bash
stellar contract deploy --wasm-hash $VAULT_WASM_HASH --source sender --network testnet
stellar contract invoke --id $VAULT --source sender --network testnet -- \
  init --sender $(stellar keys address sender) \
       --recipient_key $RECIPIENT_PUBKEY_HEX --token $TOKEN_ID
```

Do this from the sender console through the API routes or the generated bindings.
Verify exact CLI flags with `stellar contract deploy --help`.

## 5. Contract bindings

```bash
stellar contract bindings typescript \
  --contract-id $VAULT --network testnet \
  --output-dir web/lib/contract
```

Regenerate after each contract change. Custom-account auth is the unusual part:
the recipient signs an authorization entry and not the whole transaction.

## 6. Recipient signing and relaying

Flow:

1. App builds the invocation `token.transfer(vault, payee, amount)`.
2. App simulates it via RPC to get the authorization entry and any policy error.
3. App signs the entry's preimage hash with the recipient's ed25519 key, attaching
   the 64-byte signature as the vault's `Signature` value.
4. App sends the signed entry to `POST /api/relay/transfer`.
5. The server assembles the transaction from the channel account, sets the
   footprint and resources from simulation, signs the envelope, submits, and polls
   for the result.

```ts
// Sketch: signing the auth entry (check against your stellar-sdk version)
import { authorizeEntry, Keypair } from "@stellar/stellar-sdk";

const signed = await authorizeEntry(
  entry,
  async (preimage) => {
    const sig = recipientKeypair.sign(hash(preimage.toXDR()));
    return sig; // 64 bytes; must match what __check_auth verifies
  },
  validUntilLedger,
  networkPassphrase,
);
```

The exact helper signatures and how a custom-account `Signature` value is
encoded differ by SDK version. Read the current custom-account docs and
the examples in the Stellar repos before you code this step. It is the riskiest
part of the build, so do it on day 2 and test it in isolation.

## 7. Sender wallet (Freighter)

```ts
import { isConnected, requestAccess, getNetwork, signTransaction } from "@stellar/freighter-api";

export async function connect() {
  if (!(await isConnected()).isConnected) throw new Error("Install Freighter");
  const { address } = await requestAccess();
  if ((await getNetwork()).network !== "TESTNET") throw new Error("Switch to Testnet");
  return address;
}
```

Sender actions that use Freighter: `init`, `set_rule`, `approve_once`, `reclaim`,
and the funding steps (path payment, then token transfer to the vault).

## 8. Sponsored reserves (recipient onboarding)

If the recipient also needs a classic G account (for the cash-out destination):

1. Sender or relayer creates the account using sponsorship: a transaction with
   `beginSponsoringFutureReserves`, `createAccount`, `changeTrust` for `MUSDC`,
   and `endSponsoringFutureReserves`.
2. The recipient signs only the end-sponsoring operation.
3. The recipient now holds `MUSDC` with no XLM of their own.

Add this recipient G account as a payee with category `allowance`. Cash-out starts
from there.

## 9. Event indexer

Vercel functions are short-lived, so there is no `setInterval` loop. Run one
catch-up pass per invocation: when the history screen loads, or from a scheduled
job (Vercel Cron; the Hobby plan allows only daily runs). The cursor is stored in
Postgres between passes.

```ts
import { rpc } from "@stellar/stellar-sdk";

// Called from an API route. One pass: read new events since the saved cursor, then stop.
export async function indexOnce() {
  const server = new rpc.Server(process.env.RPC_URL!);
  const cursor = (await loadCursor()) ?? (await server.getLatestLedger()).sequence;
  const res = await server.getEvents({
    startLedger: cursor,
    filters: [{ type: "contract", contractIds: [process.env.TOKEN_ID!] }],
    limit: 200,
  });
  for (const ev of res.events) await handleTransferEvent(ev); // keep only vault-related
  await saveCursor(res.latestLedger + 1);
}
```

- Filter token `transfer` events by the vault address in `from`.
- RPC keeps events for a limited window, so index regularly during judging.
- Make handlers idempotent, since two passes can overlap.

## 10. SEP-24 cash-out

Real flow:

1. Fetch the anchor's `stellar.toml`; read `WEB_AUTH_ENDPOINT` and `TRANSFER_SERVER_SEP0024`.
2. SEP-10 authentication for the recipient's G account.
3. `POST /transactions/withdraw/interactive` for the asset; open the returned URL.
4. Poll the transaction; when the anchor asks for payment, send the asset to the
   anchor's account with the memo.

On testnet the anchor won't pay out real local currency, and uptime varies. Build
`anchor.ts` with `RealAnchor` and `MockAnchor` behind one interface. Demo with
`MockAnchor` and a visible "Simulated" badge, and show `RealAnchor` if the test
anchor is up.

## 11. Data flow

```
Recipient signs auth entry -> relayer (API route) -> Soroban RPC
                                                    |
                          vault.__check_auth enforces policy
                                                    |
                      token.transfer succeeds or the tx fails with a policy error
                                                    |
        indexer reads events -> DB -> sender dashboard and recipient history
```

## 12. Troubleshooting

| Symptom | Likely cause |
|---|---|
| Simulation fails inside `__check_auth` | Policy rejection, or signature encoding mismatch |
| `op_no_trust` | Recipient or payee account lacks a trustline to `MUSDC` |
| Path payment fails | No liquidity or offers between the source asset and `MUSDC` |
| Auth entry expired | `validUntilLedger` too low; set it a few minutes ahead |
| Vault state disappeared | Entry TTL expired; call `extend_ttl` on rules and config |
| Relayer rejected | Channel account out of XLM or sequence number conflict |
| Events missing | Indexer started after the retention window |
| Everything gone | Testnet reset; rerun `deploy-testnet.sh` |

## 13. Production notes (post-hackathon)

- Replace the in-app key with passkey signing (secp256r1) for the recipient.
- Add a timelock on `reclaim` and a global outflow cap.
- Use multisig for the relayer and admin keys.
- Audit the vault contract before holding real funds.
- Partner with a licensed remittance or anchor operator for compliance and
  local-currency payout.
