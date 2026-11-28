# IMPLEMENTATION.md

## 1. Scope

Ship the core loop only: create invoice, fund escrow, advance, release, repay.
Mock the fiat payout. Anything else goes on the roadmap slide.

## 2. Repo layout

```
invoicefloat/
  contracts/invoice_float/
    Cargo.toml
    src/lib.rs
    src/test.rs
  backend/
    src/index.ts          # Express API
    src/indexer.ts        # polls Soroban RPC getEvents
    src/db.ts             # SQLite or Postgres
  frontend/               # Next.js (App Router)
  scripts/
    deploy-testnet.sh
  .env.example
```

## 3. Contract design

### Storage

| Key | Type | Storage | Purpose |
|---|---|---|---|
| `Config` | struct | instance | admin, token, advance_bps, fee_bps, review_secs |
| `Pool` | struct | instance | liquid, outstanding, total_shares |
| `Shares(Address)` | i128 | persistent | LP share balance |
| `Invoice(u64)` | struct | persistent | invoice record |
| `NextId` | u64 | instance | counter |

### Invoice state machine

```
Created -> Funded -> Delivered -> Released
                  \-> Refunded
```

An advance can be taken while `Funded` or `Delivered`, at most once per invoice
(`advanced: bool`).

### Types

```rust
#[contracttype]
#[derive(Clone, PartialEq)]
pub enum Status { Created, Funded, Delivered, Released, Refunded }

#[contracttype]
#[derive(Clone)]
pub struct Invoice {
    pub freelancer: Address,
    pub client: Address,
    pub amount: i128,
    pub status: Status,
    pub advanced: bool,
    pub advance_amount: i128,
    pub delivered_at: u64,
}
```

### Functions

| Function | Caller | Behavior |
|---|---|---|
| `init(admin, token, advance_bps, fee_bps, review_secs)` | admin | one-time setup |
| `create_invoice(freelancer, client, amount) -> u64` | freelancer | creates `Created` invoice |
| `fund(id)` | client | transfers `amount` token into contract, status `Funded` |
| `mark_delivered(id)` | freelancer | status `Delivered`, stores timestamp |
| `request_advance(id)` | freelancer | pays `amount * advance_bps / 10000` from pool; `pool.liquid -= x; pool.outstanding += x` |
| `release(id)` | client, or anyone after `delivered_at + review_secs` | settles escrow (see below) |
| `refund(id)` | admin (stub for dispute) | returns funds to client; blocked if advanced |
| `deposit(lp, amount)` | LP | mints shares |
| `withdraw(lp, shares)` | LP | burns shares, pays out of `pool.liquid` only |

### Settlement logic in `release`

```rust
let advance = inv.advance_amount;            // 0 if no advance taken
let fee = advance * cfg.fee_bps / 10_000;
let to_pool = advance + fee;
let to_freelancer = inv.amount - to_pool;    // if advanced; else full amount

if inv.advanced {
    token.transfer(&env.current_contract_address(), &freelancer, &to_freelancer);
    pool.liquid += to_pool;                  // principal + fee returns to pool
    pool.outstanding -= advance;
} else {
    token.transfer(&env.current_contract_address(), &freelancer, &inv.amount);
}
inv.status = Status::Released;
```

Make sure `to_pool <= inv.amount` is guaranteed: with advance_bps = 9000 and
fee_bps <= 500, `to_pool` is at most 0.9 * 1.05 = 94.5% of the amount.

### Share accounting

- First deposit: shares = amount.
- Later: shares = amount * total_shares / (liquid + outstanding).
- Pool value = `liquid + outstanding`, so fees raise share price.
- `withdraw` is capped by `pool.liquid`, since outstanding funds are lent out.

### Events

Emit on every state change so the indexer can rebuild state:
`("invoice", "created")`, `"funded"`, `"delivered"`, `"advanced"`, `"released"`,
`("pool", "deposit")`, `("pool", "withdraw")`. Include `id` and amounts.

### Security checklist

- `require_auth()` on every state-changing call, for the correct party.
- Check status transitions explicitly; reject anything out of order.
- Use checked arithmetic or confirm overflow-checks are on in `Cargo.toml`.
- Never allow `refund` after an advance (pool would lose funds).
- Bump TTL on persistent entries (`extend_ttl`) for invoices and shares.

## 4. Contract tests (`src/test.rs`)

Use `soroban_sdk::testutils` and a registered Stellar Asset Contract for the token.

1. Happy path without an advance: fund, deliver, release, freelancer gets 100%.
2. Happy path with an advance: freelancer gets 90% early; pool gets principal + fee; freelancer gets the remainder.
3. Cannot advance twice. Cannot advance before funded.
4. Auto-release works only after `review_secs` (advance the ledger timestamp in the test).
5. LP share math: two LPs, a fee-bearing cycle, check payouts.
6. Withdraw blocked beyond `pool.liquid`.
7. Auth: wrong caller panics on every function.

Run: `cargo test`

## 5. Deployment script (`scripts/deploy-testnet.sh`)

Verify flags against your installed CLI version (`stellar --help`).

```bash
#!/usr/bin/env bash
set -euo pipefail
NET=testnet

# Identities (funded via friendbot)
for who in admin freelancer client lp; do
  stellar keys generate $who --network $NET --fund 2>/dev/null || true
done

# Mock USDC: classic asset issued by admin, wrapped as a Soroban token
ISSUER=$(stellar keys address admin)
stellar contract asset deploy --asset "MUSDC:$ISSUER" --source admin --network $NET || true
TOKEN=$(stellar contract id asset --asset "MUSDC:$ISSUER" --network $NET)

# Build and deploy the contract
stellar contract build
WASM=$(ls target/wasm32*/release/invoice_float.wasm | head -n1)
CONTRACT=$(stellar contract deploy --wasm "$WASM" --source admin --network $NET)

stellar contract invoke --id "$CONTRACT" --source admin --network $NET -- \
  init --admin "$ISSUER" --token "$TOKEN" \
  --advance_bps 9000 --fee_bps 300 --review_secs 172800

# TODO: add trustlines for freelancer/client/lp, then mint mUSDC to them
echo "CONTRACT_ID=$CONTRACT" >> .env
echo "TOKEN_ID=$TOKEN" >> .env
```

Note: the build output folder is `wasm32-unknown-unknown` on older toolchains and
`wasm32v1-none` on newer ones, which is why the script globs it.

## 6. Backend

Stack: Node.js, Express, `@stellar/stellar-sdk`, SQLite (swap for Postgres later).

### Responsibilities

- **Indexer:** poll `getEvents` from Soroban RPC every ~3s from the last seen
  ledger; decode events; upsert into `invoices` and `pool_events` tables.
- **REST API:**
  - `GET /invoices?address=G...` list invoices for a user
  - `GET /invoices/:id`
  - `GET /pool` liquidity, outstanding, share price, utilization
  - `POST /cashout` start a (simulated) SEP-24 withdrawal
  - `GET /health`
- **Webhooks (optional):** notify the freelancer by email when an invoice is funded.

### Tables

```sql
CREATE TABLE invoices (
  id INTEGER PRIMARY KEY, freelancer TEXT, client TEXT, amount TEXT,
  status TEXT, advanced INTEGER, advance_amount TEXT,
  delivered_at INTEGER, updated_ledger INTEGER
);
CREATE TABLE cursor (id INTEGER PRIMARY KEY CHECK (id = 1), ledger INTEGER);
```

### Rule of thumb

The chain is the source of truth. The backend is a read cache plus off-chain
integrations. Never store state in the DB that the contract can't reproduce.

## 7. Frontend

Stack: Next.js (App Router), TypeScript, Tailwind, `@stellar/freighter-api`,
generated contract bindings.

### Pages

| Route | Who | Content |
|---|---|---|
| `/` | all | pitch, connect wallet |
| `/freelancer` | freelancer | invoices, "Get advance" button, cash-out |
| `/pay/[id]` | client | invoice details, Fund and Approve buttons |
| `/pool` | LP | deposit/withdraw, APY, utilization |

### Wallet flow

1. `isConnected` / `requestAccess` via Freighter, network must be TESTNET.
2. Build the transaction with the generated bindings client.
3. `signTransaction` via Freighter, submit, and wait for confirmation.
4. Refresh from the backend API.

## 8. Build order (2 to 4 days)

| Day | Goal |
|---|---|
| 1 | Contract + tests green; deploy script works from scratch |
| 2 | Backend indexer + API; generated bindings |
| 3 | Frontend: freelancer, client, pool pages; full loop in browser |
| 4 | Simulated cash-out, polish, demo video, README, slides |

## 9. Definition of done

- One command rebuilds the entire demo on a fresh testnet.
- The full loop works in the browser with three different Freighter accounts.
- Contract tests cover the cases listed in section 4.
- The cash-out screen is clearly labeled as a simulation.
