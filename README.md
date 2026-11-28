# Amana

Money that arrives with its purpose attached.

Amana is a remittance protocol on Stellar. A diaspora sender funds a family
member's **policy vault**, a Soroban smart account whose spending rules are
enforced on-chain. School fees can only go to the school. Rent goes to the
landlord. The weekly allowance is capped. Anything outside the rules needs the
sender's one-tap approval.

## The problem

Nigeria receives tens of billions of dollars in remittances every year, and
senders still face the same issues:
- **Trust:** "Will it be spent on what I intended?"
- **FX loss:** fees and bad rates between GBP/EUR/USD and naira.
- **Friction:** recipients need XLM, wallets and exchanges just to get started.

## How it works

1. **Sender** creates a link for a recipient and sets rules, for example:
   - School: pay to the school's address only, up to X per term
   - Rent: pay to the landlord's address only, up to Y per month
   - Allowance: up to Z per week to the recipient's own cash-out account
2. **Sender funds the vault** in any supported asset. A Stellar path payment
   converts it to the settlement stablecoin.
3. **Recipient** spends from the vault in the app. The contract itself checks
   every transfer against the rules.
4. **Out-of-policy request?** The recipient taps "Ask sender." The sender approves
   once, and the vault allows that single payment.
5. **Cash-out:** the allowance goes to the recipient's own Stellar account, then
   through an anchor (SEP-24) to local currency.

## Why it needs Stellar

| Stellar feature | Used for |
|---|---|
| Soroban custom account (`__check_auth`) | Spending policy enforced at the account level, so it can't be bypassed from the app |
| Path payments | Sender pays in one asset; funds land as the settlement asset in one atomic step |
| Sponsored reserves | Recipient account and trustline need no XLM from the recipient |
| Fee-bump / relayer | Recipient signs only; the relayer pays fees |
| Anchors (SEP-24) | Cash-out to local currency |

## Architecture

```
 Sender app (Next.js)          Recipient app (Next.js, mobile-first)
   Freighter                      passkey or key held in-app
        \                          /
         \                        /
          Next.js API routes (relayer, indexer, requests, anchor)
          Postgres, deployed on Vercel
                       |
              Soroban RPC / Horizon
                       |
              AmanaVault contract (custom account)
```

## Repo layout

- `contracts/amana_vault/` Soroban policy vault (Rust)
- `web/` Next.js project: sender console, recipient app, and the API routes
  (relayer, event indexer, approval requests, anchor adapter)
- `scripts/` one-command testnet deploy and demo seed

## Quick start (testnet)

Prerequisites: Rust, Stellar CLI, Node.js 20.12+, a Postgres database
(any provider; put its connection string in `DATABASE_URL`).

```bash
cp .env.example .env        # then set DATABASE_URL
./scripts/deploy-testnet.sh
cd web && npm install && npm run dev
```

## Demo script (3 minutes)

1. Sender sets up a vault: School (cap), Rent (cap), Weekly allowance.
2. Sender funds it by converting GBP stablecoin to the settlement asset.
3. Recipient pays the school: succeeds.
4. Recipient tries to pay an unknown address: the contract rejects it.
5. Recipient taps "Ask sender"; the sender approves once; the payment succeeds.
6. Recipient cashes out the allowance (simulated anchor on testnet).

## Status

| Feature | Status |
|---|---|
| Policy vault (payee rules, caps, periods) | Target for MVP |
| One-time approvals | Target for MVP |
| Path-payment funding | Target for MVP |
| Relayer (gasless recipient) | Target for MVP |
| SEP-24 cash-out | Simulated on testnet |
| Multi-recipient households | Roadmap |
| Sender-side AI spend insights | Roadmap |

## License

MIT
