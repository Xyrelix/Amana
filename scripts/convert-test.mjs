// Integration check for funding a vault from pounds (web/lib/vault-tx.ts convertAndFund), on testnet.
// Run from the repo root after scripts/setup-fx.mjs, with the app running:
//   VAULT=C... SENDER_SECRET=S... node scripts/convert-test.mjs
// Converts 100 GBPT. The sender needs at least 100 GBPT (setup-fx.mjs tops it up to 1,000).
import { createRequire } from "node:module";

process.loadEnvFile(".env");
const sdk = createRequire(new URL("../web/package.json", import.meta.url))("@stellar/stellar-sdk");
const { Horizon, Keypair, TransactionBuilder } = sdk;
const tx = await import("../web/lib/vault-tx.ts");

const { VAULT, SENDER_SECRET } = process.env;
for (const [k, v] of Object.entries({ VAULT, SENDER_SECRET })) if (!v) throw new Error(`${k} is required`);
const API = process.env.API_URL ?? "http://127.0.0.1:3000";
const sourceAsset = process.env.NEXT_PUBLIC_SOURCE_ASSET;
const settlementAsset = process.env.NEXT_PUBLIC_SETTLEMENT_ASSET;
if (!sourceAsset || !settlementAsset) throw new Error("Run scripts/setup-fx.mjs first");

const sender = Keypair.fromSecret(SENDER_SECRET);
const source = sender.publicKey();
const sign = async (x) => { const t = TransactionBuilder.fromXDR(x, process.env.NEXT_PUBLIC_NETWORK_PASSPHRASE); t.sign(sender); return t.toXDR(); };
const horizon = new Horizon.Server(process.env.NEXT_PUBLIC_HORIZON_URL);
const gbpt = async () => {
  const [code, issuer] = sourceAsset.split(":");
  const b = (await horizon.loadAccount(source)).balances.find((x) => x.asset_code === code && x.asset_issuer === issuer);
  return BigInt(Math.round(Number(b?.balance ?? 0) * 1e7));
};
const vaultBalance = async () => BigInt((await (await fetch(`${API}/api/vaults/${VAULT}/state`)).json()).balance);

let failed = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : "  -> " + detail}`); if (!ok) failed++; };
const amount = 100n * 10_000_000n; // 100 GBPT

// Demanding 5% more than the pool can give must fail cleanly: nothing converted, nothing added.
const [g0, v0] = [await gbpt(), await vaultBalance()];
let refused = false;
try {
  await tx.convertAndFund({ source, vault: VAULT, token: process.env.NEXT_PUBLIC_TOKEN_ID, sourceAsset, settlementAsset, amount, slippageBps: -500, sign });
} catch { refused = true; }
check("a conversion below the required price fails", refused);
check("and moves nothing", (await gbpt()) === g0 && (await vaultBalance()) === v0, `gbpt ${g0} -> ${await gbpt()}, vault ${v0} -> ${await vaultBalance()}`);

// A normal conversion: the vault gains exactly what arrived, within 1% of the quote.
const quote = await tx.quoteConversion({ sourceAsset, destAsset: settlementAsset, amount });
const phases = [];
const r = await tx.convertAndFund({
  source, vault: VAULT, token: process.env.NEXT_PUBLIC_TOKEN_ID, sourceAsset, settlementAsset, amount, sign,
  onPhase: (p) => phases.push(p),
});
const [g1, v1] = [await gbpt(), await vaultBalance()];
console.log(`  quoted ${Number(quote.destAmount) / 1e7} MUSDC, received ${Number(r.received) / 1e7} MUSDC`);
check("exactly 100 GBPT left the sender's wallet", g0 - g1 === amount, `${g0 - g1}`);
check("the vault grew by exactly what arrived", v1 - v0 === r.received, `${v1 - v0} vs ${r.received}`);
check("what arrived is within 1% of the quote", r.received >= (quote.destAmount * 99n) / 100n, `${r.received} vs quote ${quote.destAmount}`);
check("two signed steps, reported in order", phases.length === 2 && phases[0].startsWith("Step 1") && phases[1].startsWith("Step 2"), JSON.stringify(phases));
console.log(`  convert ${r.convertTx}\n  fund    ${r.fundTx}`);

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
