// One-time testnet setup for funding from pounds: issues a test GBP asset (GBPT), seeds a
// GBPT/MUSDC liquidity pool so path payments have a route, gives the sender some GBPT, and writes
// the public asset settings into .env. Safe to re-run: every step checks before it acts.
//
//   node scripts/setup-fx.mjs        (repo root; after scripts/deploy-testnet.sh)
//
// Pool price: 1 GBPT ~ 1.27 MUSDC (seeded 100,000 GBPT : 127,000 MUSDC, 0.3% pool fee).
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

process.loadEnvFile(".env");
const sdk = createRequire(new URL("../web/package.json", import.meta.url))("@stellar/stellar-sdk");
const { Asset, Horizon, Keypair, LiquidityPoolAsset, LiquidityPoolFeeV18, Operation, TransactionBuilder, getLiquidityPoolId } = sdk;

const HORIZON_URL = process.env.HORIZON_URL ?? "https://horizon-testnet.stellar.org";
const PASS = process.env.NETWORK_PASSPHRASE;
const horizon = new Horizon.Server(HORIZON_URL);
const cli = (...args) => execFileSync("stellar", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const step = (m) => console.log(`- ${m}`);
const exists = (n) => { try { cli("keys", "address", n); return true; } catch { return false; } };

const SEED_GBPT = "100000", SEED_MUSDC = "127000", SENDER_GBPT = 1000;

for (const n of ["issuer", "sender"]) if (!exists(n)) throw new Error(`No '${n}' identity: run scripts/deploy-testnet.sh first`);
if (!exists("market")) { cli("keys", "generate", "market", "--network", "testnet", "--fund"); step("created and funded the market account"); }

const kp = (n) => Keypair.fromSecret(cli("keys", "secret", n));
const issuer = kp("issuer"), market = kp("market"), sender = kp("sender");
const GBPT = new Asset("GBPT", issuer.publicKey());
const MUSDC = new Asset("MUSDC", issuer.publicKey());

// Pool assets must be in canonical order.
const [assetA, assetB] = Asset.compare(GBPT, MUSDC) < 0 ? [GBPT, MUSDC] : [MUSDC, GBPT];
const poolAsset = new LiquidityPoolAsset(assetA, assetB, LiquidityPoolFeeV18);
// (SDK 17 returns a plain Uint8Array here, so convert explicitly.)
const poolId = Buffer.from(getLiquidityPoolId("constant_product", { assetA, assetB, fee: LiquidityPoolFeeV18 })).toString("hex");

async function submit(signer, ops) {
  const account = await horizon.loadAccount(signer.publicKey());
  const tx = new TransactionBuilder(account, { fee: "1000", networkPassphrase: PASS });
  for (const op of ops) tx.addOperation(op);
  const built = tx.setTimeout(0).build();
  built.sign(signer);
  return horizon.submitTransaction(built);
}

const balances = async (pk) => (await horizon.loadAccount(pk)).balances;
const holds = (bals, pred) => bals.some(pred);
const isAsset = (a) => (b) => b.asset_code === a.getCode() && b.asset_issuer === a.getIssuer();

// Trustlines: market holds GBPT, MUSDC and the pool share; the sender holds GBPT.
let mb = await balances(market.publicKey());
const marketOps = [];
if (!holds(mb, isAsset(GBPT))) marketOps.push(Operation.changeTrust({ asset: GBPT }));
if (!holds(mb, isAsset(MUSDC))) marketOps.push(Operation.changeTrust({ asset: MUSDC }));
if (!holds(mb, (b) => b.liquidity_pool_id === poolId)) marketOps.push(Operation.changeTrust({ asset: poolAsset }));
if (marketOps.length) { await submit(market, marketOps); step(`added ${marketOps.length} trustline(s) for market`); }
if (!holds(await balances(sender.publicKey()), isAsset(GBPT))) {
  await submit(sender, [Operation.changeTrust({ asset: GBPT })]);
  step("added a GBPT trustline for the sender");
}

// Seed the pool once.
const pool = await horizon.liquidityPools().liquidityPoolId(poolId).call().catch(() => null);
const reserves = Number(pool?.total_shares ?? 0);
if (!reserves) {
  await submit(issuer, [
    Operation.payment({ destination: market.publicKey(), asset: GBPT, amount: SEED_GBPT }),
    Operation.payment({ destination: market.publicKey(), asset: MUSDC, amount: SEED_MUSDC }),
  ]);
  const [maxA, maxB] = assetA.equals(GBPT) ? [SEED_GBPT, SEED_MUSDC] : [SEED_MUSDC, SEED_GBPT];
  // Price is B per A; allow the whole range on the first deposit.
  await submit(market, [Operation.liquidityPoolDeposit({
    liquidityPoolId: poolId, maxAmountA: maxA, maxAmountB: maxB,
    minPrice: { n: 1, d: 1000 }, maxPrice: { n: 1000, d: 1 },
  })]);
  step(`seeded the GBPT/MUSDC pool (${SEED_GBPT} GBPT : ${SEED_MUSDC} MUSDC)`);
}

// Top the sender up to SENDER_GBPT.
const have = Number((await balances(sender.publicKey())).find(isAsset(GBPT))?.balance ?? 0);
if (have < SENDER_GBPT) {
  await submit(issuer, [Operation.payment({ destination: sender.publicKey(), asset: GBPT, amount: (SENDER_GBPT - have).toFixed(7) })]);
  step(`topped the sender up to ${SENDER_GBPT} GBPT`);
}

// Public settings for the browser.
const settings = {
  NEXT_PUBLIC_HORIZON_URL: HORIZON_URL,
  NEXT_PUBLIC_SOURCE_ASSET: `GBPT:${issuer.publicKey()}`,
  NEXT_PUBLIC_SETTLEMENT_ASSET: `MUSDC:${issuer.publicKey()}`,
};
let env = readFileSync(".env", "utf8");
for (const [k, v] of Object.entries(settings)) {
  env = new RegExp(`^${k}=.*$`, "m").test(env) ? env.replace(new RegExp(`^${k}=.*$`, "m"), `${k}=${v}`) : `${env.trimEnd()}\n${k}=${v}\n`;
}
writeFileSync(".env", env);

const quote = (await horizon.strictSendPaths(GBPT, "100", [MUSDC]).call()).records[0];
console.log(`\nReady. Pool ${poolId.slice(0, 12)}…; 100 GBPT converts to about ${quote?.destination_amount ?? "?"} MUSDC.`);
console.log("Wrote NEXT_PUBLIC_HORIZON_URL, NEXT_PUBLIC_SOURCE_ASSET and NEXT_PUBLIC_SETTLEMENT_ASSET to .env.");
