// Isolated end-to-end check of the relayer against a deployed test vault (INTEGRATION.md section 6).
// Run from the repo root:
//   VAULT=C... PAYEE=G... RECIPIENT_SECRET=S... STRANGER=G... node scripts/relay-test.mjs
// Expects: in-policy payments succeed; unknown payee, over-cap, bad-signature and zero-amount
// payments are rejected with the vault's specific reason. Spends 100 MUSDC per run, so use a
// payee rule with at least that much room left in the period. The vault also needs the funds:
// the over-cap case fails on the rule before any balance check, but the in-policy ones transfer.
import { createRequire } from "node:module";

process.loadEnvFile(".env");
const { Keypair } = createRequire(new URL("../web/package.json", import.meta.url))("@stellar/stellar-sdk");
const { prepareTransfer, submitTransfer, PolicyError } = await import("../web/lib/server/relayer.ts");

const { VAULT, PAYEE, RECIPIENT_SECRET, STRANGER } = process.env;
for (const [k, v] of Object.entries({ VAULT, PAYEE, RECIPIENT_SECRET, STRANGER })) {
  if (!v) throw new Error(`${k} is required`);
}
const recipient = Keypair.fromSecret(RECIPIENT_SECRET);

// With API_URL set (e.g. http://127.0.0.1:3000) the same checks go through the HTTP routes.
const API = process.env.API_URL;

async function post(path, body) {
  const res = await fetch(API + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

async function pay(payee, amount, signer = recipient) {
  const t = { vault: VAULT, payee, amount };
  const sign = (p) => Buffer.from(signer.sign(Buffer.from(p.payloadHex, "hex"))).toString("hex");
  if (!API) {
    const p = await prepareTransfer(t);
    return submitTransfer({ ...t, nonce: p.nonce, validUntilLedger: p.validUntilLedger, signatureHex: sign(p) });
  }
  const prep = await post("/api/relay/prepare", t);
  if (prep.status !== 200) throw new Error(`prepare ${prep.status}: ${prep.body.error}`);
  const p = prep.body;
  const out = await post("/api/relay/transfer", { ...t, nonce: p.nonce, validUntilLedger: p.validUntilLedger, signatureHex: sign(p) });
  if (out.status === 422) throw Object.assign(new PolicyError(out.body.error), { code: out.body.code, reason: out.body.error });
  if (out.status !== 200) throw new Error(`transfer ${out.status}: ${out.body.error}`);
  return out.body;
}

let failed = 0;
// expected: null for a payment that must succeed, or the PolicyError code it must be rejected with.
async function expect(name, expected, fn) {
  try {
    const r = await fn();
    console.log(expected === null ? `PASS ${name}: ${r.hash}` : `FAIL ${name}: succeeded but should have been rejected (${expected})`);
    if (expected !== null) failed++;
  } catch (e) {
    const got = e instanceof PolicyError ? e.code : "other";
    const good = expected !== null && got === expected;
    const why = e instanceof PolicyError ? e.reason : String(e.message).split("\n")[0].slice(0, 160);
    console.log(good ? `PASS ${name}: ${got} - "${why}"` : `FAIL ${name}: expected ${expected ?? "success"}, got ${got}: ${why}`);
    if (!good) failed++;
  }
}

const MUSDC = 10_000_000n; // 7 decimals
await expect("in-policy 50 MUSDC to school", null, () => pay(PAYEE, String(50n * MUSDC)));
await expect("unknown payee", "NotAllowed", () => pay(STRANGER, String(1n * MUSDC)));
await expect("over cap (ask far more than any cap)", "OverCap", () => pay(PAYEE, String(100_000n * MUSDC)));
await expect("wrong signing key", "BadSignature", () => pay(PAYEE, String(10n * MUSDC), Keypair.random()));
// Over HTTP a zero amount is refused earlier, by the route's own validation, so only test it directly.
if (!API) await expect("zero amount", "NotAllowed", () => pay(PAYEE, "0"));
await expect("another in-policy 50 MUSDC", null, () => pay(PAYEE, String(50n * MUSDC)));

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
