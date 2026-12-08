# IMPLEMENTATION.md

## 1. Scope

Ship one loop: sender creates vault with rules, funds it, recipient spends
within the rules, the contract rejects everything else, and the sender can
approve one-offs. Mock only the fiat cash-out.

## 2. Key design decisions

1. **The vault is a custom account contract.** Its `__check_auth` runs whenever
   the vault is the `from` in a token transfer, and it decides whether to allow it.
2. **The recipient holds a signing key**, an ed25519 key kept in the browser
   (a passkey later). They sign authorization payloads and never need XLM.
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
  web/                  # Next.js (App Router): UI and API in one project, deployable to Vercel
    app/                # pages: /, /sender, /sender/vault/[id], /sender/approve/[id], /recipient
    app/api/            # route handlers: vaults, relay, requests, cashout, health
    components/         # ui.tsx, logo, motion, sender-panels.tsx, recipient-panels.tsx
    lib/                # client code
      api.ts            # typed API client
      freighter.ts      # wallet connect and signing
      vault-tx.ts       # the sender's on-chain actions (deploy, init, rules, fund, approve)
      recipient-key.ts  # recipient's key, and prepare -> sign -> submit
    lib/server/
      relayer.ts        # builds, fee-sponsors, submits txs; classifies refusals
      verify-approval.ts, verify-vault.ts   # check sender transactions against the ledger
      chain-read.ts     # read-only contract calls (balance, rules, spent)
      anchor.ts         # RealAnchor (stub) + MockAnchor
      db.ts             # Postgres
      http.ts           # validation and error handling for routes
      indexer.ts        # on-demand catch-up of each vault's token events (payment history)
  scripts/              # deploy-testnet.sh and the integration tests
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

### Contract skeleton (the original design sketch)

The shipped contract is `contracts/amana_vault/src/lib.rs` (`soroban-sdk` 30). It
follows this sketch with these differences:
- `set_rule` rejects a zero cap or period (a zero period would divide by zero), and
  `approve_once` rejects an amount of zero or less.
- The spent total uses `checked_add`.
- `extend_ttl` is called on the config, rules, approvals and spent records.
- `remove_rule`, `rule_of` and `spent_of` are added.
- `init` stays a plain function; there is no `__constructor`.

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

Questions the sketch left open, now answered by the tests and testnet:
- `__check_auth` can write storage: the spent totals and consumed approvals persist.
- A custom account's signature is a plain 64-byte ed25519 signature over the
  authorization payload, passed as `scvBytes`. The SDK's `authorizeEntry` helper only
  handles classic accounts, so the relayer builds the entry by hand
  (see INTEGRATION.md section 6).
- A refusal surfaces as `Error(Auth, InvalidAction)`; the vault's own error code
  (`2` not allowed, `4` over cap) is in the simulation's diagnostic events, and the
  relayer reads it from there. A bad signature traps in `ed25519_verify`, so it shows
  up as a crypto error instead.

### Security checklist

- Reject anything that is not exactly `token.transfer` with the vault as `from`.
- Guard against zero or negative amounts.
- Per-payee caps are per period, so also keep a global weekly cap if you want a
  hard ceiling on total outflow.
- A compromised recipient key can spend only within the rules. State this in the pitch.
- Sender can `reclaim` any time (a contract function; the console has no button for it
  yet). Decide whether you want a delay (a timelock) in the roadmap.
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

Three more cover a wrong token, a zero or negative amount, and calling `init` twice.
All 12 pass. Run: `cargo test`

Integration tests that run against testnet live in `scripts/` (relay, approval, vault
creation and live state); each documents its inputs at the top.

Testing custom accounts is fiddly. Start with the unit-level logic and the
auth-mocking helpers in `soroban_sdk::testutils`, then test end to end on testnet.

## 6. Funding with path payments

**Built** (`convertAndFund` in `web/lib/vault-tx.ts`). The console's Add money card offers
"Pay in MUSDC" (a direct `token.transfer`) or "Pay in GBPT" (converted).

Classic path payments and Soroban invocations can't share one transaction, so
converting is two steps and two wallet signatures:

1. **Convert:** a `pathPaymentStrictSend` from the source asset to the settlement asset,
   paid to the sender's own account. The route and price come from Horizon's
   `strict-send` path finder. `destMin` is the quote less 1%, so if the price moves more
   than that, the conversion fails and nothing moves.
2. **Add:** `token.transfer(sender, vault, amount)` for exactly what arrived. That amount
   comes from the wallet's settlement-asset balance before and after the conversion,
   not from the quote.

If step 1 succeeds and step 2 is cancelled, the converted MUSDC stays in the sender's
wallet. The card shows a live quote while the sender types.

On testnet the GBPT/MUSDC route comes from a liquidity pool that `scripts/setup-fx.mjs`
seeds (see INTEGRATION.md section 3).

## 7. Server (API routes)

The server side lives in the same Next.js project as the UI: route handlers in
`web/app/api/` and shared code in `web/lib/server/`. On Vercel they run as
serverless functions, so there is no long-running process and no local file storage.

Stack: Next.js route handlers, `@stellar/stellar-sdk`, Postgres (any provider,
set through `DATABASE_URL`).

### Relayer

Two stateless steps (`web/lib/server/relayer.ts`):

1. `POST /api/relay/prepare` takes `{vault, payee, amount}` and returns a nonce, an
   expiry ledger and the 32-byte payload the recipient must sign.
2. The recipient signs the payload in the browser. `POST /api/relay/transfer` takes
   the same fields plus the 64-byte signature, **rebuilds the whole transaction
   itself**, simulates it (which runs the vault's `__check_auth`), signs as the relayer
   and submits. It never accepts transaction XDR from the client, so a caller can't add
   operations to a transaction the relayer pays for. The recipient never holds XLM.

A vault refusal comes back as HTTP 422 with `code` and a plain-language message
(`NotAllowed`, `OverCap`, `BadSignature`). Passing a `requestId` ties the payment to a
sender-approved request and marks it `used` after it settles.

Limits on what one vault can make the relayer do, all overridable by env (see `.env.example`):
- **Attempts:** at most 30 payment attempts per vault per hour, refused ones included, so
  nobody can flood the relayer with simulations. Over the limit: 429 `RateLimited`.
- **Fee per payment:** at most 0.1 XLM. Over it: 422 `FeeTooHigh`.
- **Fees per day:** at most 2 XLM of sponsored fees per vault per 24 hours. Over it: 429 `FeeCap`.

Both fee checks run after simulation and before the relayer signs, so a payment over a cap
is never submitted and costs nothing. Usage is logged in `relay_log`. Two simultaneous
requests can each take the last free slot; that small overshoot is accepted for now.

### Approval requests

```sql
CREATE TABLE requests (
  id SERIAL PRIMARY KEY, vault TEXT, payee TEXT, amount TEXT,
  note TEXT, status TEXT,   -- pending | approved | declined | used
  created_at BIGINT, approval_tx TEXT UNIQUE
);
```

- `POST /api/requests` recipient submits a blocked payment with a note.
- `GET /api/requests?vault=C...` sender sees pending requests.
- To approve, the sender's wallet calls `approve_once` on the vault, then
  `PATCH /api/requests/:id` sends the transaction hash. The server **verifies it
  against the ledger** before marking the request `approved`: the transaction
  succeeded, came from the vault's sender, and is a single `approve_once` call on that
  vault with exactly that payee and amount. `approval_tx` is unique, so one approval
  can't back two requests.
- To decline, the sender's wallet signs a text message (SEP-53, no transaction and no fee):
  `Amana: decline request <id> in vault <vault>`. The server verifies it against the
  vault's registered sender with `Keypair.verifyMessage`. Because the message names the
  request, a signature can only ever decline that one request.
- Only the relay route sets `used`, after a payment settles. Clients can't.

### Vault registration and live state

- The sender console deploys and initializes a vault from the browser (two wallet
  signatures), then `POST /api/vaults` registers it with the `init` transaction hash.
  The server checks that the sender's own transaction called `init` with this recipient
  key and the deployment's token, and that the deployed code is the Amana vault wasm.
  Nobody can register a vault with a sender or key it doesn't really have.
- `GET /api/vaults?sender=G...` lists a sender's vaults.
- The chain is the source of truth for rules, spending and balances.
  `GET /api/vaults/:id/state` reads them with simulated calls (`rule_of`, `spent_of`,
  `balance`). The vault has no "list rules" function, so the database only remembers
  which payees to look up (`POST /api/vaults/:id/payees`). An indexed payee shows up
  only if the vault really has a rule for it.

### Indexer

**Built** (`web/lib/server/indexer.ts`). `GET /api/vaults/:id/history` runs one catch-up
pass for that vault, then returns its movements newest first. A pass reads the settlement
token's `transfer` events out of and into the vault, and `mint` events into it, from a saved
per-vault cursor, and stores them in `vault_events` (idempotent by event id). That keeps
history beyond RPC's roughly one-week event window. If the chain can't be reached, the
route answers from what is stored and flags it as `stale`. Both the sender's vault page
and the recipient page show the list, labeled from the vault's point of view ("Paid School
fees", "Added by sender", "Taken back by sender"). A vault's first pass starts about a
day before it was registered; anything older than RPC's window is not recoverable.

### API summary

| Route | Purpose |
|---|---|
| `POST /api/vaults` | register a vault (verified against its `init` transaction) |
| `GET /api/vaults?sender=G...` | a sender's vaults |
| `GET /api/vaults/:id` | the registered vault (sender, recipient key) |
| `GET /api/vaults/:id/state` | live balance, rules and spent per rule, read from the chain |
| `POST /api/vaults/:id/payees` | remember a payee to look up |
| `GET /api/vaults/:id/account`, `POST /api/vaults/:id/account` | the recipient's own account: status; sponsored setup (prepare, then submit the signed hash) |
| `POST /api/relay/prepare` | the payload the recipient signs |
| `POST /api/relay/transfer` | relay a signed recipient payment |
| `POST /api/requests`, `GET /api/requests` | approval flow |
| `GET /api/requests/:id`, `PATCH /api/requests/:id` | read a request; approve (with proof) or decline |
| `POST /api/cashout` | start (simulated) SEP-24 withdrawal |
| `GET /api/health` | liveness and a database check (503 if Postgres is unreachable) |

## 8. Frontend

Stack: Next.js (App Router), TypeScript, Tailwind v4, `lucide-react` icons, `motion`
for subtle reveals, `@stellar/freighter-api`. There are no generated contract bindings:
the sender's calls are built directly in `web/lib/vault-tx.ts` and the server's reads in
`web/lib/server/chain-read.ts`. Palette: cream, deep forest green and gold, from the logo.

| Route | User | Content |
|---|---|---|
| `/` | all | pitch, role choice |
| `/sender` | sender | connect Freighter, list vaults, create a vault |
| `/sender/vault/[id]` | sender | balance, rules (add, remove), add money, recipient link, pending approvals |
| `/sender/approve/[id]` | sender | one-tap approval, signed in the wallet |
| `/recipient?vault=C...` | recipient | signing key, pay from the vault, ask sender, pay approved requests, cash out |

Design notes:
- The recipient app shows the vault's plain-language reason when a payment is refused,
  with an "Ask your sender to approve it" action for out-of-policy payments.
- The recipient's key card flags a key that doesn't match the vault before any payment.
- A failed key load never offers to create a new key, so a good key can't be overwritten.
- The recipient page shows per-rule status ("School fees: 300 of 500 available").
- Mobile: every page fits a 320 px screen without sideways scrolling; buttons are at least
  40 px tall; a rule's Pay button scrolls the pay form into view and focuses the amount.

## 9. Build order (3 to 5 days)

| Day | Goal | Status |
|---|---|---|
| 1 | Contract + core tests; deploy script from scratch | Done |
| 2 | Recipient signing + relayer; one in-policy payment on testnet | Done |
| 3 | Sender console, rules, funding with path payment | Done |
| 4 | Approval flow, indexer, history UI | Done |
| 5 | Simulated cash-out, polish, demo video, slides | Cash-out simulated; slides in `pitch/`; video not done |

## 10. Definition of done

- One command rebuilds the full demo on a fresh testnet. *Partly: `deploy-testnet.sh`
  rebuilds the contract, accounts, token and `.env`; the sender still needs MUSDC
  minted by hand and a vault created in the console.*
- The demo shows an allowed payment, a rejected payment with the on-chain
  reason, and a sender-approved one-off. *Done.*
- Recipient completes everything without holding XLM. *Done.*
- The cash-out screen is clearly labeled as a simulation. *Done.*
