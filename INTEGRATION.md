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
TOKEN_ID=                 # settlement token (SAC of mock USDC); filled by the deploy script
VAULT_WASM_HASH=          # filled by the deploy script
RELAYER_SECRET=           # server only, never NEXT_PUBLIC_; filled by the deploy script
ANCHOR_HOME_DOMAIN=testanchor.stellar.org
DATABASE_URL=             # Postgres connection string (Neon, Supabase, or local)
ANCHOR_MODE=mock          # mock (default) or real
```

Public (exposed to the browser): `NEXT_PUBLIC_RPC_URL`, `NEXT_PUBLIC_TOKEN_ID`,
`NEXT_PUBLIC_NETWORK_PASSPHRASE` and `NEXT_PUBLIC_VAULT_WASM_HASH` (the browser deploys
vaults from this wasm). The deploy script writes the token and wasm values. The UI and
the API are one Next.js project, so the browser calls the API at the same origin
(`/api/...`) and needs no API URL. On Vercel, set these in the project settings;
locally, `web/next.config.js` loads the repo-root `.env`.

The server verifies the sender's transactions against `RPC_URL`, `TOKEN_ID` and
`VAULT_WASM_HASH`, so a deployment's values must match the vaults it serves.

## 3. Assets for the demo

- **Settlement asset:** your own `MUSDC`, issued by an admin account and wrapped
  with `stellar contract asset deploy`. Swapping to real USDC later is a config change.
- **Source asset for path payments:** `GBPT`, a test pound, issued by the same `issuer`.
  `node scripts/setup-fx.mjs` (run once after the deploy script) creates a `market`
  account, seeds a GBPT/MUSDC liquidity pool at about 1 GBPT to 1.27 MUSDC with a 0.3%
  fee, gives the sender 1,000 GBPT, and writes `NEXT_PUBLIC_HORIZON_URL`,
  `NEXT_PUBLIC_SOURCE_ASSET` and `NEXT_PUBLIC_SETTLEMENT_ASSET` to `.env`. It is safe to
  re-run. Without liquidity there is no route and the conversion is refused. Leave
  `NEXT_PUBLIC_SOURCE_ASSET` unset and the console offers MUSDC only.

## 4. Deploying a vault per recipient

```bash
stellar contract deploy --wasm-hash $VAULT_WASM_HASH --source sender --network testnet
stellar contract invoke --id $VAULT --source sender --network testnet -- \
  init --sender $(stellar keys address sender) \
       --recipient_key $RECIPIENT_PUBKEY_HEX --token $TOKEN_ID
```

The sender console does this in the browser (`deployVault` and `initVault` in
`web/lib/vault-tx.ts`): two wallet signatures, then the server verifies the `init`
transaction and registers the vault. The CLI above is for debugging. The deploy uses a
random salt, so each call creates a new vault.

## 5. Contract bindings

**Not used.** The sender's calls are built directly in `web/lib/vault-tx.ts` and the
server's read-only calls in `web/lib/server/chain-read.ts`, which keeps the contract's
small surface easy to follow. Generated bindings
(`stellar contract bindings typescript`) remain an option if the surface grows.
Custom-account auth is the unusual part: the recipient signs an authorization
payload and not the whole transaction.

## 6. Recipient signing and relaying

**Built and tested** (`web/lib/server/relayer.ts`, `web/lib/recipient-key.ts`). Flow:

1. App calls `POST /api/relay/prepare` with `{vault, payee, amount}`. The server picks a
   random 63-bit nonce and an expiry ledger (about 10 minutes ahead), builds the
   authorization for `token.transfer(vault, payee, amount)` and returns the nonce, the
   expiry and the 32-byte payload hash.
2. App signs that payload with the recipient's ed25519 key (64-byte signature).
3. App calls `POST /api/relay/transfer` with the same fields plus the signature.
4. The server **rebuilds the transaction itself** from those fields (it never accepts
   client-built XDR), attaches the signature as the vault's `Signature` (`scvBytes`),
   simulates it, signs as the relayer and submits.

Notes from building it:
- The SDK's `authorizeEntry` helper builds classic-account signatures, so for a custom
  account the relayer builds the `SorobanAuthorizationEntry` by hand and computes the
  payload as the hash of the Soroban-authorization preimage (network id, nonce,
  expiry ledger, invocation).
- Simulation runs `__check_auth`, so a refusal surfaces before any fee is spent. The
  simulation error text is only `Error(Auth, InvalidAction)`; the vault's own error
  code is in the diagnostic events, and the relayer maps it to a stable `code` and
  message (see IMPLEMENTATION.md section 4).
- Transactions are built with no time bounds. A machine whose clock disagrees with the
  network fails wall-clock bounds with `tx_too_late`; the auth entry's expiry ledger
  already limits how long a payment stays valid.

## 7. Sender wallet (Freighter)

`web/lib/freighter.ts` wraps `@stellar/freighter-api`: `connect()` (checks Freighter is
installed and on Testnet), `currentAddress()` (the address if the site is already
allowed, with no popup) and `signXdr()`.

Every sender action is a transaction from the sender's own account, built in
`web/lib/vault-tx.ts` with an injectable signer (Freighter in the browser, a plain
keypair in the scripts): deploy, `init`, `set_rule`, `remove_rule`, `approve_once`, and
funding, either a direct token transfer or a classic path payment followed by one.
`reclaim` exists on the contract but has no console button yet.

The Freighter popup itself is untested. The browser tests answer Freighter's message
protocol with an emulated wallet that signs with the sender's key, which covers
everything the app sends and receives but not the extension's own UI.

## 8. Sponsored reserves (recipient onboarding)

**Built** for the recipient's own account (`web/lib/server/onboard.ts`, served by
`/api/vaults/:id/account`, card "Your account" on the recipient page). That account is
the recipient's signing key as a G address: the allowance rule pays it and cash-out
starts from it.

1. `POST /api/vaults/:id/account` with no body: the relayer builds one transaction with
   `beginSponsoringFutureReserves`, `createAccount` (0 XLM, if the account doesn't exist),
   `changeTrust` for `MUSDC` (if missing) and `endSponsoringFutureReserves`, and returns
   its hash.
2. The recipient's key signs the hash in the browser.
3. `POST` again with the signature and the prepared fields: the server rebuilds the same
   transaction, checks the signature, adds the relayer's, and submits. No client-built XDR
   is accepted, the same rule as the payment relayer.

Limits: the account is derived from the vault's registered recipient key, so the relayer
only sponsors accounts of registered vaults, once each, locking 1.5 XLM per account. The
relayer's sequence number is shared with payments, so a payment landing between the two
steps makes setup fail with "try again". Payees that are classic accounts (school,
landlord) still need their own `MUSDC` trustline; the demo seed adds those with the CLI.

## 9. Event indexer

**Built** (`web/lib/server/indexer.ts`, served by `GET /api/vaults/:id/history`). What
testnet showed while building it:
- A Stellar Asset Contract transfer has four topics, `["transfer", from, to, "CODE:ISSUER"]`,
  with the amount as the value; a mint has `["mint", to, "CODE:ISSUER"]`. Topic filters
  match the exact number of topics.
- `getEvents` scans a slice of about 10,000 ledgers per call and can return an empty page
  with a new cursor. Page until the cursor stops moving; stopping at the first empty page
  misses everything.
- The retention window's oldest ledger moves while you page, so a start ledger right at
  the edge is rejected. The indexer keeps a margin of 50 ledgers.

The design as first planned, which the implementation follows:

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

**Status:** `MockAnchor` is built and used by the demo (fixed rate, instant, always
labeled "Simulated" in the UI). `RealAnchor` is a stub that throws.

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
        chain reads (rule_of, spent_of, balance) -> sender console and vault state
        indexer reads events (on demand) -> DB -> payment history on both pages
```

## 12. Troubleshooting

| Symptom | Likely cause |
|---|---|
| Simulation fails inside `__check_auth` | Policy rejection, or signature encoding mismatch |
| `Error(Auth, InvalidAction)` with no detail | The vault refused the payment; its reason (`NotAllowed`, `OverCap`) is in the diagnostic events, which the relayer already reads |
| `Error(Contract, #10)` on funding | The sender's wallet doesn't hold enough MUSDC; mint more with the `issuer` identity |
| `tx_too_late` | The local clock disagrees with the network; transactions here use no time bounds |
| Vault page shows no rules | Rules are looked up by indexed payee; add the payee (the console does this when it sets a rule) |
| Approve says the vault belongs to another wallet | Switch Freighter to the vault's sender account |
| Dev pages reload in a loop or hang on "Loading…" | Dev-server live reload gone stale (an old tab, or files changing inside `web/`); restart `npm run dev`, or test against `npm run build && npm start` |
| `op_no_trust` | Recipient or payee account lacks a trustline to `MUSDC` |
| Path payment fails | No liquidity or offers between the source asset and `MUSDC` |
| Auth entry expired | `validUntilLedger` too low; set it a few minutes ahead |
| Vault state disappeared | Entry TTL expired; call `extend_ttl` on rules and config |
| Relayer rejected | Channel account out of XLM or sequence number conflict |
| Events missing | Indexer started after the retention window |
| Everything gone | Testnet reset; rerun `deploy-testnet.sh` |

## 13. Production notes (post-hackathon)

- Replace the in-app key with passkey signing (secp256r1) for the recipient. It lives
  in `localStorage` today, so any script on the page can read it.
- Check that the real Freighter extension's `signMessage` output verifies with
  `Keypair.verifyMessage` (SEP-53). The decline flow was tested with an emulated wallet
  that signs per SEP-53, not with the extension itself.
- Make the relayer limits exact under concurrency (a row lock or an atomic counter), and
  add a global cap across all vaults.
- `approve_once` keeps one slot per payee; make it per request if overlapping
  approvals matter.
- Add a timelock on `reclaim` and a global outflow cap.
- Use multisig for the relayer and admin keys.
- Audit the vault contract before holding real funds.
- Partner with a licensed remittance or anchor operator for compliance and
  local-currency payout.
