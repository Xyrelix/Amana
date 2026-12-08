# Amana

Money that arrives with its purpose attached.

Amana is a remittance protocol on Stellar. A diaspora sender funds a family
member's **policy vault**, a Soroban smart account whose spending rules are
enforced on-chain. School fees can only go to the school. Rent goes to the
landlord. The weekly allowance is capped. Anything outside the rules needs the
sender's one-tap approval.

Status: working end to end on **Stellar testnet**. Live demo:
https://amana-prop-pay.vercel.app. See [Status](#status) for what
is built, what is simulated and what is planned.

## The problem

Nigeria receives tens of billions of dollars in remittances every year, and
senders still face the same issues:
- **Trust:** "Will it be spent on what I intended?"
- **FX loss:** fees and bad rates between GBP/EUR/USD and naira.
- **Friction:** recipients need XLM, wallets and exchanges just to get started.

## How it works

1. **Sender** creates a vault for a recipient (using the recipient's public key)
   and sets rules, for example:
   - School: pay to the school's address only, up to X per term
   - Rent: pay to the landlord's address only, up to Y per month
   - Allowance: up to Z per week to the recipient's own cash-out account
2. **Sender adds money** to the vault, either in the settlement token (MUSDC on testnet)
   or in pounds (GBPT on testnet), which a Stellar path payment converts on the way in.
3. **Recipient** spends from the vault in the app. The contract itself checks
   every transfer against the rules, and the recipient never needs XLM.
4. **Out-of-policy request?** The vault refuses with a plain-language reason. The
   recipient taps "Ask sender." The sender approves once (a real on-chain
   `approve_once`), and the recipient taps "Pay now."
5. **Cash-out:** the allowance goes to the recipient's own Stellar account, then
   through an anchor (SEP-24) to local currency. This step is simulated.

## Why it needs Stellar

| Stellar feature | Used for | Status |
|---|---|---|
| Soroban custom account (`__check_auth`) | Spending policy enforced at the account level, so it can't be bypassed from the app | Built |
| Relayer / fee sponsorship | Recipient signs only; the relayer pays fees | Built |
| Path payments | Sender pays in pounds; funds land in the vault as the settlement asset | Built |
| Sponsored reserves | Recipient account and trustline need no XLM from the recipient | Built |
| Anchors (SEP-24) | Cash-out to local currency | Simulated |

## Architecture

```
 Sender console (Next.js)       Recipient app (Next.js, mobile-first)
   Freighter signs                key held in the browser (passkey later)
        \                          /
         \                        /
          Next.js API routes (relayer, requests, chain reads, anchor)
          Postgres, deployable on Vercel
                       |
              Soroban RPC / Horizon
                       |
              AmanaVault contract (custom account)
```

The sender signs their own transactions in Freighter (deploy, rules, funding,
approvals). The recipient signs only a payload; the relayer builds, submits and
pays for the transaction.

## Repo layout

- `contracts/amana_vault/` Soroban policy vault (Rust), with unit tests
- `web/` Next.js project: sender console, recipient app, and the API routes
  (relayer, approval verification, chain reads, anchor adapter)
- `scripts/` testnet deploy, and integration tests that run against the real chain

## Quick start (testnet)

Prerequisites: Rust, the Stellar CLI, Node.js 20.12+, a Postgres database (any
provider, or a local one), and the Freighter wallet set to **Testnet**.

```bash
cp .env.example .env              # then set DATABASE_URL
./scripts/deploy-testnet.sh       # builds the wasm, funds test accounts, deploys MUSDC,
                                  # uploads the vault, and writes the rest of .env
npm --prefix web install
node scripts/setup-fx.mjs         # optional: test pounds (GBPT) + a GBPT/MUSDC pool, so the
                                  # console can fund from pounds. Run before building.
npm --prefix web run build && npm --prefix web start   # or: npm --prefix web run dev
```

Open http://localhost:3000. The sender needs testnet XLM and some MUSDC: mint MUSDC
to the sender's address with the `issuer` identity the deploy script creates:

```bash
stellar contract invoke --id $TOKEN_ID --source issuer --network testnet -- \
  mint --to <sender G address> --amount 100000000   # 10 MUSDC (7 decimals)
```

## Demo script (3 minutes)

Preparation: with the app running, `node scripts/demo-seed.mjs` creates and funds the
test accounts (the recipient is a fresh key with no XLM each run), tops the sender up with MUSDC, and sets up a fresh vault with three
rules and 600 MUSDC. It prints the console and recipient links and the addresses to
type. Run it again to reset between rehearsals. Then use two browser profiles: the
sender's with Freighter (import `stellar keys secret sender`), and the recipient's
(import `stellar keys secret recipient` on the recipient page).

To show vault creation live instead, create one from the console with the recipient's
public key, then add rules and money as in steps 1 to 3.

1. Sender connects Freighter and creates a vault with the recipient's public key.
2. Sender adds rules: School fees (cap, per term), Rent (cap, per month).
3. Sender adds money to the vault.
4. Recipient opens the vault link and pays the school: it succeeds, with no XLM held.
5. Recipient tries an unknown address: the vault refuses and says why.
6. Recipient taps "Ask your sender"; the sender approves once in Freighter;
   the recipient taps "Pay now" and the payment succeeds.
7. Recipient taps "Set up my account": Amana creates their own account and pays its
   reserve, still with no XLM held. Paying the weekly allowance to it now works.
8. Recipient cashes out the allowance (simulated anchor, labeled as such).

## Status

| Feature | Status |
|---|---|
| Policy vault (payee rules, caps, periods) | Done. 12 unit tests; deployed and exercised on testnet |
| One-time approvals | Done. The server verifies each approval against the ledger |
| Relayer (gasless recipient) | Done. Refusals return the vault's reason (`NotAllowed`, `OverCap`, `BadSignature`) |
| Sender console (create vault, rules, funding, approvals) | Done. Tested end to end with an emulated Freighter; the real extension popup is not yet tested |
| Recipient app (key, pay, ask sender, pay approved) | Done. The key is kept in browser storage for now |
| Path-payment funding | Done. Pay in GBPT; Stellar converts to MUSDC, with a live quote and 1% price protection |
| Sponsored reserves | Done. The relayer creates the recipient's own account (allowance and cash-out) with 0 XLM and a MUSDC trustline, and sponsors both reserves; the recipient signs once. Payees (school, landlord) still add their own trustline |
| Event indexer and payment history | Done. Read from the chain on demand and kept in Postgres past RPC's one-week window |
| SEP-24 cash-out | Simulated on testnet |
| Multi-recipient households | Roadmap |
| Sender-side AI spend insights | Roadmap |

Known limitations: testnet only; the recipient's key in `localStorage` should become
a passkey before real funds; the relayer's per-vault limits can be overshot slightly by
simultaneous requests; the vault keeps
one approval slot per payee, so a second approval for the same payee overwrites the
first until it is used; the vault is unaudited.

## Testing

```bash
cd contracts/amana_vault && cargo test        # contract unit tests
```

Integration tests run against testnet and a running dev or production server; each
script documents its inputs at the top:

- `scripts/relay-test.mjs` recipient payments and the vault's refusal reasons
- `scripts/approve-test.mjs` the approval flow and its verification rules
- `scripts/vault-test.mjs`, `scripts/vault-api-test.mjs` vault creation, registration and live state
- `scripts/convert-test.mjs` funding from pounds: conversion, exact amounts, price protection
- `scripts/onboard-test.mjs` sponsored setup of a brand-new recipient account that never holds XLM

## License

MIT
