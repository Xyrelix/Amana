// Isolated end-to-end check of the relayer against a deployed test vault (INTEGRATION.md section 6).
// Run from the repo root:
//   VAULT=C... PAYEE=G... RECIPIENT_SECRET=S... STRANGER=G... node scripts/relay-test.mjs
// Expects: in-policy payment succeeds; unknown payee, over-cap and wrong-key payments are rejected.
import { createRequire } from "node:module";

process.loadEnvFile(".env");
const { Keypair } = createRequire(new URL("../web/package.json", import.meta.url))("@stellar/stellar-sdk");
const { prepareTransfer, submitTransfer, PolicyError } = await import("../web/lib/server/relayer.ts");

const { VAULT, PAYEE, RECIPIENT_SECRET, STRANGER } = process.env;
for (const [k, v] of Object.entries({ VAULT, PAYEE, RECIPIENT_SECRET, STRANGER })) {
  if (!v) throw new Error(`${k} is required`);
}
const recipient = Keypair.fromSecret(RECIPIENT_SECRET);

async function pay(payee, amount, signer = recipient) {
  const t = { vault: VAULT, payee, amount };
  const p = await prepareTransfer(t);
  const signatureHex = Buffer.from(signer.sign(Buffer.from(p.payloadHex, "hex"))).toString("hex");
  return submitTransfer({ ...t, nonce: p.nonce, validUntilLedger: p.validUntilLedger, signatureHex });
}

let failed = 0;
async function expect(name, ok, fn) {
  try {
    const r = await fn();
    console.log(ok ? `PASS ${name}: ${r.hash}` : `FAIL ${name}: succeeded but should have been rejected`);
    if (!ok) failed++;
  } catch (e) {
    const why = String(e.message).split("\n")[0].slice(0, 160);
    // A rejection only counts if the vault refused it during simulation, not some other error.
    const good = !ok && e instanceof PolicyError;
    console.log(good ? `PASS ${name}: rejected by vault: ${why}` : `FAIL ${name}: ${e instanceof PolicyError ? "policy" : "other"} error: ${why}`);
    if (!good) failed++;
  }
}

const MUSDC = 10_000_000n; // 7 decimals
await expect("in-policy 100 MUSDC to school", true, () => pay(PAYEE, String(100n * MUSDC)));
await expect("unknown payee", false, () => pay(STRANGER, String(1n * MUSDC)));
await expect("over cap (cap 300/week, 100 spent, ask 250)", false, () => pay(PAYEE, String(250n * MUSDC)));
await expect("wrong signing key", false, () => pay(PAYEE, String(10n * MUSDC), Keypair.random()));
await expect("second in-policy payment (100 more, total 200)", true, () => pay(PAYEE, String(100n * MUSDC)));

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
