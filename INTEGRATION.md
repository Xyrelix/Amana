# INTEGRATION.md

How Advanta connects to Stellar and the outside world.

## 1. Networks and endpoints

Confirm these against the current Stellar docs before use.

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
CONTRACT_ID=
TOKEN_ID=
ADMIN_PUBLIC=
ANCHOR_HOME_DOMAIN=testanchor.stellar.org
DATABASE_URL=./data/invoicefloat.db
```

Frontend (public): `NEXT_PUBLIC_RPC_URL`, `NEXT_PUBLIC_CONTRACT_ID`,
`NEXT_PUBLIC_NETWORK_PASSPHRASE`.

Never put secret keys in `NEXT_PUBLIC_` variables or in the repo.

## 3. Contract bindings

Generate a typed TypeScript client from the deployed contract:

```bash
stellar contract bindings typescript \
  --contract-id $CONTRACT_ID --network testnet \
  --output-dir frontend/src/contract
cd frontend/src/contract && npm install && npm run build
```

Usage:

```ts
import { Client } from "./contract";

const client = new Client({
  contractId: process.env.NEXT_PUBLIC_CONTRACT_ID!,
  networkPassphrase: process.env.NEXT_PUBLIC_NETWORK_PASSPHRASE!,
  rpcUrl: process.env.NEXT_PUBLIC_RPC_URL!,
  publicKey: userAddress,
  signTransaction: freighterSign, // see section 4
});

const tx = await client.request_advance({ id: 1n });
await tx.signAndSend();
```

Regenerate the bindings after every contract change.

## 4. Freighter wallet

```ts
import {
  isConnected, requestAccess, getNetwork, signTransaction,
} from "@stellar/freighter-api";

export async function connect() {
  if (!(await isConnected()).isConnected) throw new Error("Install Freighter");
  const { address } = await requestAccess();
  const { network } = await getNetwork();
  if (network !== "TESTNET") throw new Error("Switch Freighter to Testnet");
  return address;
}

export const freighterSign = async (xdr: string) => {
  const res = await signTransaction(xdr, {
    networkPassphrase: process.env.NEXT_PUBLIC_NETWORK_PASSPHRASE!,
  });
  return res; // adapt to the return shape of your installed version
};
```

The Freighter API shape has changed between versions, so check the installed
package's types.

## 5. Token setup (mock USDC)

1. Admin issues `MUSDC` as a classic asset.
2. Wrap it with `stellar contract asset deploy` to get the Soroban token ID.
3. Each user account needs a **trustline** to `MUSDC` before it can hold it.
4. Admin sends mUSDC to the client and the LP for the demo.

Swapping to real USDC later means changing `TOKEN_ID` and the trustline asset.
No contract changes are needed, since both use the same token interface.

## 6. Backend event indexer

```ts
import { rpc } from "@stellar/stellar-sdk";

const server = new rpc.Server(process.env.RPC_URL!);
let cursorLedger = loadCursor() ?? (await server.getLatestLedger()).sequence;

setInterval(async () => {
  const res = await server.getEvents({
    startLedger: cursorLedger,
    filters: [{ type: "contract", contractIds: [process.env.CONTRACT_ID!] }],
    limit: 200,
  });
  for (const ev of res.events) {
    handleEvent(ev); // decode topics/value, upsert DB rows
  }
  cursorLedger = res.latestLedger + 1;
  saveCursor(cursorLedger);
}, 3000);
```

Notes:
- RPC retains events for a limited window, so keep the indexer running during the demo
  and store its cursor.
- Decode values with `scValToNative`.
- Make `handleEvent` idempotent (upsert by invoice id).

## 7. SEP-24 cash-out (anchor)

Real flow (interactive deposit/withdraw):

1. Fetch `stellar.toml` from the anchor's home domain; read `WEB_AUTH_ENDPOINT`
   and `TRANSFER_SERVER_SEP0024`.
2. Authenticate with SEP-10 (challenge transaction signed by the user).
3. `POST /transactions/withdraw/interactive` with the asset code; get back a URL.
4. Open the URL in a popup so the user completes the anchor's KYC/bank form.
5. Poll `/transaction?id=...` until the anchor requests payment, then send the
   asset to the anchor's account with the given memo.

Testnet reality: the test anchor does not pay out real local currency, and its
availability varies. Plan:

- Build an `anchor.ts` interface with two implementations: `RealAnchor` (SEP-24)
  and `MockAnchor` (returns a fake interactive URL, simulates status changes).
- Default to `MockAnchor` in the demo, show a "Simulated" badge, and describe the
  real integration in the pitch. If the test anchor is up, show it as a bonus.

## 8. Data flow summary

```
Freighter signs tx -> Soroban RPC -> contract emits event
                                         |
              backend indexer polls getEvents -> DB
                                         |
            frontend reads GET /invoices, /pool (and simulates tx via RPC)
```

## 9. Troubleshooting

| Symptom | Likely cause |
|---|---|
| `op_no_trust` or transfer fails | Account has no trustline to the asset |
| Simulation fails with an auth error | Wrong account signing, or missing `require_auth` handling |
| `resource limit exceeded` | Too much storage or too many reads in one call; simplify |
| Invoice vanished after a few days | Persistent entry TTL expired; call `extend_ttl` |
| Freighter shows the wrong network | Switch to Testnet in the extension settings |
| Events missing | Indexer started after the retention window, or wrong `startLedger` |
| Everything gone | Testnet reset; rerun `deploy-testnet.sh` |

## 10. Production notes (post-hackathon)

- Move to mainnet with real USDC and a real anchor partner.
- Move the admin key to a multisig or HSM; don't leave it in an env file.
- Audit the contract before holding real LP funds.
- Add dispute arbitration and a client risk score before raising `advance_bps`.
