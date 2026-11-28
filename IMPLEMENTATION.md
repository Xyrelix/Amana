# IMPLEMENTATION.md

## 1. Scope

Ship one loop: sender creates vault with rules, funds it, recipient spends
within the rules, the contract rejects everything else, and the sender can
approve one-offs. Mock only the fiat cash-out.

## 2. Key design decisions

1. **The vault is a custom account contract.** Its `__check_auth` runs whenever
   the vault is the `from` in a token transfer, and it decides whether to allow it.
2. **The recipient holds a signing key**, either an ed25519 key kept in the
   app or a passkey later. They sign authorization entries and never need XLM.
3. **The sender's powers are admin functions on the vault** (`set_rule`,
   `approve_once`, `reclaim`), authorized by the sender's normal Stellar account.
   The sender never signs through `__check_auth`, which keeps it simple.
4. **Only one operation is ever authorized for the recipient:** `transfer` on the
   settlement token, with the vault as `from`. Everything else is rejected.
5. **A relayer submits transactions and pays fees.** The recipient only signs.

## 3. Repo layout

```
amana/
  contracts/amana_vault/
    Cargo.toml
    src/lib.rs
    src/test.rs
  web/                  # Next.js (App Router): UI and API in one project, deployed to Vercel
    app/                # pages
    app/api/            # route handlers: vaults, requests, cashout, health
    lib/                # client helpers (api.ts, freighter.ts)
    lib/server/
      relayer.ts        # builds, fee-sponsors, submits txs
      indexer.ts        # reads getEvents
      anchor.ts         # RealAnchor + MockAnchor
      db.ts             # Postgres
      http.ts           # validation and error handling for routes
  scripts/deploy-testnet.sh
  .env.example
```

## 4. Contract design

### Storage

| Key | Value | Storage |
|---|---|---|
| `Cfg` | `{ sender: Address, recipient_key: BytesN<32>, token: Address }` | instance |
| `Rule(Address)` | `{ category: Symbol, cap: i128, period: u64 }` | persistent |
| `Spent(Address, u64)` | `i128` (amount spent by payee in a period index) | temporary or persistent |
| `OneTime(Address)` | `i128` (single approved amount for a payee) | persistent |

`period index = ledger_timestamp / period_seconds`.

### Public functions

| Function | Caller auth | Behavior |
|---|---|---|
| `init(sender, recipient_key, token)` | sender | one-time setup |
| `set_rule(payee, category, cap, period)` | sender | add or update an allowed payee |
| `remove_rule(payee)` | sender | remove a payee |
| `approve_once(payee, amount)` | sender | allow one out-of-policy payment |
| `reclaim(amount)` | sender | move funds from the vault back to the sender |
| `rule_of(payee)` / `spent_of(payee)` | none | read helpers for the UI |
| `__check_auth(...)` | recipient signature | the policy engine (below) |

### Policy logic in `__check_auth`

For each `Context::Contract` in `auth_contexts`:

1. `ctx.contract == cfg.token` and `ctx.fn_name == "transfer"`; else reject.
2. Decode args: `from`, `to`, `amount`. Require `from == this vault`.
3. If `OneTime(to) >= amount`: consume it and allow.
4. Else load `Rule(to)`; reject if none.
5. Compute `idx = now / rule.period`; `spent = Spent(to, idx)`.
6. Reject if `spent + amount > rule.cap`; else store the new total and allow.

### Contract skeleton (not compiled; adjust to your `soroban-sdk` version)

```rust
#![no_std]
use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractimpl, contracttype,
    crypto::Hash,
    symbol_short, Address, Bytes, BytesN, Env, Symbol, TryIntoVal, Vec,
};

#[contracttype]
#[derive(Clone)]
pub struct Cfg {
    pub sender: Address,
    pub recipient_key: BytesN<32>,
    pub token: Address,
}

#[contracttype]
#[derive(Clone)]
pub struct Rule {
    pub category: Symbol,
    pub cap: i128,
    pub period: u64, // seconds
}

#[contracttype]
pub enum DataKey {
    Cfg,
    Rule(Address),
    Spent(Address, u64),
    OneTime(Address),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    AlreadyInit = 1,
    NotAllowed = 2,
    BadArgs = 3,
    OverCap = 4,
}

#[contract]
pub struct AmanaVault;

#[contractimpl]
impl AmanaVault {
    pub fn init(env: Env, sender: Address, recipient_key: BytesN<32>, token: Address) {
        if env.storage().instance().has(&DataKey::Cfg) {
            panic!("already init");
        }
        sender.require_auth();
        env.storage().instance().set(&DataKey::Cfg, &Cfg { sender, recipient_key, token });
    }

    pub fn set_rule(env: Env, payee: Address, category: Symbol, cap: i128, period: u64) {
        let cfg = Self::cfg(&env);
        cfg.sender.require_auth();
        env.storage().persistent().set(&DataKey::Rule(payee), &Rule { category, cap, period });
    }

    pub fn approve_once(env: Env, payee: Address, amount: i128) {
        let cfg = Self::cfg(&env);
        cfg.sender.require_auth();
        env.storage().persistent().set(&DataKey::OneTime(payee), &amount);
    }

    pub fn reclaim(env: Env, amount: i128) {
        let cfg = Self::cfg(&env);
        cfg.sender.require_auth();
        soroban_sdk::token::Client::new(&env, &cfg.token)
            .transfer(&env.current_contract_address(), &cfg.sender, &amount);
    }

    fn cfg(env: &Env) -> Cfg {
        env.storage().instance().get(&DataKey::Cfg).unwrap()
    }
}

#[contractimpl]
impl CustomAccountInterface for AmanaVault {
    type Signature = BytesN<64>;
    type Error = Error;

    #[allow(non_snake_case)]
    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: BytesN<64>,
        auth_contexts: Vec<Context>,
    ) -> Result<(), Error> {
        let cfg = Self::cfg(&env);

        // 1. Recipient's key must have signed this authorization.
        let msg: Bytes = signature_payload.into();
        env.crypto().ed25519_verify(&cfg.recipient_key, &msg, &signature);

        // 2. Every authorized call must be an in-policy token transfer.
        for ctx in auth_contexts.iter() {
            let Context::Contract(c) = ctx else { return Err(Error::NotAllowed) };
            if c.contract != cfg.token || c.fn_name != symbol_short!("transfer") {
                return Err(Error::NotAllowed);
            }

            let from: Address = c.args.get(0).ok_or(Error::BadArgs)?
                .try_into_val(&env).map_err(|_| Error::BadArgs)?;
            let to: Address = c.args.get(1).ok_or(Error::BadArgs)?
                .try_into_val(&env).map_err(|_| Error::BadArgs)?;
            let amount: i128 = c.args.get(2).ok_or(Error::BadArgs)?
                .try_into_val(&env).map_err(|_| Error::BadArgs)?;

            if from != env.current_contract_address() || amount <= 0 {
                return Err(Error::NotAllowed);
            }

            // One-time approval path
            let ot_key = DataKey::OneTime(to.clone());
            if let Some(approved) = env.storage().persistent().get::<_, i128>(&ot_key) {
                if approved >= amount {
                    env.storage().persistent().remove(&ot_key);
                    continue;
                }
            }

            // Standing rule path
            let rule: Rule = env.storage().persistent()
                .get(&DataKey::Rule(to.clone())).ok_or(Error::NotAllowed)?;
            let idx = env.ledger().timestamp() / rule.period;
            let sk = DataKey::Spent(to, idx);
            let spent: i128 = env.storage().persistent().get(&sk).unwrap_or(0);
            if spent + amount > rule.cap {
                return Err(Error::OverCap);
            }
            env.storage().persistent().set(&sk, &(spent + amount));
        }
        Ok(())
    }
}
```

Things to verify against current docs before building:
- Whether your SDK version prefers a `__constructor` over `init`.
- Whether `__check_auth` may write storage in your protocol version. The Soroban
  custom-account examples include spending-limit state, but confirm.
- Authorization entries signed by a custom account use your own signature format
  (here a plain 64-byte ed25519 signature over the payload).

### Security checklist

- Reject anything that is not exactly `token.transfer` with the vault as `from`.
- Guard against zero or negative amounts.
- Per-payee caps are per period, so also keep a global weekly cap if you want a
  hard ceiling on total outflow.
- A compromised recipient key can spend only within the rules. State this in the pitch.
- Sender can `reclaim` any time. Decide whether you want a delay (a timelock)
  in the roadmap.
- Extend TTL on rules and `Cfg` so they don't expire (`extend_ttl`).

## 5. Contract tests (`src/test.rs`)

1. Payment to an allowed payee within cap: succeeds.
2. Payment to an unknown payee: rejected.
3. Payment over cap: rejected; next period resets (advance ledger time).
4. Two payments in one period that together exceed the cap: second rejected.
5. `approve_once`: allowed once, then rejected the second time.
6. Wrong signature: rejected.
7. Non-transfer call (for example `approve` on the token): rejected.
8. `from` is not the vault: rejected.
9. Only the sender can `set_rule`, `approve_once`, `reclaim`.

Run: `cargo test`

Testing custom accounts is fiddly. Start with the unit-level logic and the
auth-mocking helpers in `soroban_sdk::testutils`, then test end to end on testnet.

## 6. Funding with path payments

Classic path payments and Soroban invocations can't share one transaction, so
funding is two steps:

1. **Convert:** the sender runs `pathPaymentStrictSend` (for example GBP-stablecoin to
   the settlement asset), paying to their own account.
2. **Deposit:** the sender calls `token.transfer(sender, vault, amount)`.

The frontend runs both as one guided action: "Convert and send." If your
protocol version supports classic payments to contract addresses, you can
collapse this to one step; check the docs.

## 7. Server (API routes)

The server side lives in the same Next.js project as the UI: route handlers in
`web/app/api/` and shared code in `web/lib/server/`. On Vercel they run as
serverless functions, so there is no long-running process and no local file storage.

Stack: Next.js route handlers, `@stellar/stellar-sdk`, Postgres (any provider,
set through `DATABASE_URL`).

### Relayer

- Recipient's app builds a `token.transfer(vault, payee, amount)` invocation,
  simulates it, and signs the authorization entry with its key.
- The relayer wraps it in a transaction from a funded **channel account**,
  submits, and returns the result. The recipient never holds XLM.
- Rate-limit by recipient and cap total sponsored fees.

### Approval requests

```sql
CREATE TABLE requests (
  id SERIAL PRIMARY KEY, vault TEXT, payee TEXT, amount TEXT,
  note TEXT, status TEXT,   -- pending | approved | declined | used
  created_at BIGINT
);
```

- `POST /api/requests` recipient submits a blocked payment with a note.
- `GET /api/requests?vault=C...` sender sees pending requests.
- On approval, the sender's wallet calls `approve_once`; the server marks it
  `approved`, and the recipient app retries the payment.

### Indexer

Serverless functions can't run a polling loop. Read `getEvents` for the vault and
token transfers on demand when the history or dashboard screen loads, or on a
scheduled job (Vercel Cron), and store payments for history and the sender's
spend dashboard. Keep handlers idempotent.

### API summary

| Route | Purpose |
|---|---|
| `POST /api/vaults` | register a vault and recipient |
| `GET /api/vaults/:id` | rules, balance, spent per rule |
| `POST /api/relay/transfer` | relay a signed recipient payment |
| `POST /api/requests`, `GET /api/requests` | approval flow |
| `GET /api/requests/:id`, `PATCH /api/requests/:id` | read a request; approve, decline or mark used |
| `POST /api/cashout` | start (simulated) SEP-24 withdrawal |

## 8. Frontend

Stack: Next.js (App Router), TypeScript, Tailwind, `@stellar/freighter-api`,
generated contract bindings.

| Route | User | Content |
|---|---|---|
| `/` | all | pitch, role choice |
| `/sender` | sender | create vault, rules, fund, approvals, history |
| `/sender/approve/[id]` | sender | one-tap approval |
| `/recipient` | recipient | balance, pay school or rent, ask sender, cash out |

Design notes:
- Recipient app is mobile-first and shows plain-language rule status, such as
  "School fees: 300 of 500 available this term."
- When a payment fails policy, show a friendly "Ask sender" action. Simulate
  first so the user sees the reason before anything is submitted.

## 9. Build order (3 to 5 days)

| Day | Goal |
|---|---|
| 1 | Contract + core tests; deploy script from scratch |
| 2 | Recipient signing + relayer; one in-policy payment on testnet |
| 3 | Sender console, rules, funding with path payment |
| 4 | Approval flow, indexer, history UI |
| 5 | Simulated cash-out, polish, demo video, slides |

## 10. Definition of done

- One command rebuilds the full demo on a fresh testnet.
- The demo shows an allowed payment, a rejected payment with the on-chain
  reason, and a sender-approved one-off.
- Recipient completes everything without holding XLM.
- The cash-out screen is clearly labeled as a simulation.
