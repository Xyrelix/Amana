# Advanta

Get paid today for work you invoiced this week. Advanta is a Stellar/Soroban
payments platform for freelancers and small businesses. Clients pay into a milestone
escrow, and while the client is still reviewing, a liquidity pool advances the
freelancer ~90% of the invoice instantly. When the escrow releases, the pool is
repaid automatically and the freelancer receives the remainder.

## The problem

Freelancers in Africa wait weeks to be paid, then lose more to conversion fees.
Cash flow, not skill, is what breaks small businesses.

## How it works

1. Freelancer creates an invoice; the client funds a Soroban escrow in USDC.
2. Freelancer delivers; while the client reviews, they can request an advance.
3. The LP pool pays ~90% of the invoice to the freelancer immediately (fee applies).
4. The client approves (or the review window expires), the escrow releases, the
   pool is repaid principal + fee, and the freelancer gets the remainder.
5. The freelancer cashes out to local currency via a Stellar anchor (SEP-24).

## Architecture

```
Next.js frontend  <-->  Node.js backend  <-->  Soroban RPC / Horizon
   (Freighter)         (indexer, API)               |
                                              InvoiceFloat contract
                                              (escrow + advance + pool)
```

- `contracts/` Soroban smart contract (Rust)
- `backend/` Node.js API, event indexer, anchor integration
- `frontend/` Next.js app with Freighter wallet
- `scripts/` one-command deploy and demo seeding

## Quick start (testnet)

Prerequisites: Rust, Stellar CLI, Node.js 20+.

```bash
git clone <repo> && cd invoicefloat
cp .env.example .env

# 1. Build and deploy everything, seed demo accounts
./scripts/deploy-testnet.sh

# 2. Start backend
cd backend && npm install && npm run dev

# 3. Start frontend
cd frontend && npm install && npm run dev
```

Open http://localhost:3000 and connect Freighter set to Testnet.

## Demo script (3 minutes)

1. Client creates an invoice for 500 mUSDC and funds escrow.
2. Freelancer requests an advance and receives 450 mUSDC in seconds.
3. Client approves; escrow releases; pool is repaid with fee; freelancer gets the rest.
4. Freelancer starts a (simulated) NGN cash-out.

## Status

| Feature | Status |
|---|---|
| Milestone escrow | Done |
| Advance + repayment | Done |
| LP deposit/withdraw | Done |
| SEP-24 cash-out | Simulated on testnet |
| AI client risk score | Roadmap |
| Dispute arbitration | Roadmap |

## License

MIT
