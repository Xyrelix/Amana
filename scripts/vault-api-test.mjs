// Integration check for vault registration and live vault state, against testnet and the dev server.
// Run from the repo root:
//   SENDER_SECRET=S... RECIPIENT_SECRET=S... PAYEE=G... OTHER_VAULT=C... NON_INIT_TX=<sender tx> \
//   node scripts/vault-api-test.mjs
// PAYEE needs a MUSDC trustline. Deploys a fresh vault and spends about 1 MUSDC of the sender's balance.
import { createRequire } from "node:module";

process.loadEnvFile(".env");
const { Keypair, TransactionBuilder } = createRequire(new URL("../web/package.json", import.meta.url))("@stellar/stellar-sdk");
const tx = await import("../web/lib/vault-tx.ts");

const API = process.env.API_URL ?? "http://127.0.0.1:3000";
const { SENDER_SECRET, RECIPIENT_SECRET, PAYEE, OTHER_VAULT, NON_INIT_TX } = process.env;
for (const [k, v] of Object.entries({ SENDER_SECRET, RECIPIENT_SECRET, PAYEE })) if (!v) throw new Error(`${k} is required`);
const sender = Keypair.fromSecret(SENDER_SECRET);
const recipient = Keypair.fromSecret(RECIPIENT_SECRET);
const source = sender.publicKey();
const keyHex = Buffer.from(recipient.rawPublicKey()).toString("hex");
const token = process.env.NEXT_PUBLIC_TOKEN_ID;
const MUSDC = 10_000_000n;
const sign = async (xdr) => { const t = TransactionBuilder.fromXDR(xdr, process.env.NEXT_PUBLIC_NETWORK_PASSPHRASE); t.sign(sender); return t.toXDR(); };

const call = async (method, path, body) => {
  const res = await fetch(API + path, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
let failed = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : "  -> " + detail}`); if (!ok) failed++; };

const { vault, hash: deployTx } = await tx.deployVault({ source, wasmHash: process.env.NEXT_PUBLIC_VAULT_WASM_HASH, sign });
const { hash: initTx } = await tx.initVault({ source, vault, recipientKeyHex: keyHex, token, sign });
console.log("vault:", vault);
const reg = (over) => call("POST", "/api/vaults", { id: vault, sender: source, recipientKey: keyHex, initTx, ...over });

let r = await reg({ initTx: undefined });
check("registering without an init transaction is refused", r.status === 400, JSON.stringify(r));

r = await reg({ recipientKey: "ab".repeat(32) });
check("a different recipient key than the one initialized is refused", r.status === 400 && /does not initialize/.test(r.body.error), JSON.stringify(r));

r = await reg({ initTx: deployTx });
check("the deploy transaction is not accepted as the init proof", r.status === 400, JSON.stringify(r));

if (NON_INIT_TX) {
  r = await reg({ initTx: NON_INIT_TX });
  check("another sender transaction is not accepted as the init proof", r.status === 400, JSON.stringify(r));
}
if (OTHER_VAULT) {
  r = await reg({ id: OTHER_VAULT });
  check("the proof is bound to its own vault, not another one", r.status === 400, JSON.stringify(r));
}
const stranger = Keypair.random().publicKey();
r = await reg({ sender: stranger });
check("claiming a different sender is refused", r.status === 400 && /not sent by/.test(r.body.error), JSON.stringify(r));

r = await reg({});
check("a verified vault registers", r.status === 201 && r.body.id === vault && r.body.sender === source, JSON.stringify(r));
r = await reg({});
check("registering it twice is refused", r.status === 409, JSON.stringify(r));

r = await call("GET", `/api/vaults?sender=${source}`);
check("the sender's vault list includes it", r.status === 200 && r.body.some((v) => v.id === vault), JSON.stringify(r).slice(0, 200));

// Rules, funding and a real recipient payment, then read the live state back.
await tx.setRule({ source, vault, payee: PAYEE, category: "school", cap: String(300n * MUSDC), period: 604800, sign });
r = await call("POST", `/api/vaults/${vault}/payees`, { payee: PAYEE });
check("a payee can be indexed", r.status === 201, JSON.stringify(r));
await tx.fundVault({ source, token, vault, amount: String(1n * MUSDC), sign });

r = await call("GET", `/api/vaults/${vault}/state`);
const rule = r.body.rules?.[0];
check("state shows the funded balance", r.status === 200 && r.body.balance === String(1n * MUSDC), JSON.stringify(r));
check("state shows the rule with nothing spent", rule?.payee === PAYEE && rule.category === "school" && rule.cap === String(300n * MUSDC) && rule.period === 604800 && rule.spent === "0", JSON.stringify(r.body.rules));

const t = { vault, payee: PAYEE, amount: String(MUSDC / 2n) };
const prep = (await call("POST", "/api/relay/prepare", t)).body;
const sig = Buffer.from(recipient.sign(Buffer.from(prep.payloadHex, "hex"))).toString("hex");
r = await call("POST", "/api/relay/transfer", { ...t, nonce: prep.nonce, validUntilLedger: prep.validUntilLedger, signatureHex: sig });
check("the recipient pays 0.5 MUSDC from the new vault", r.status === 200, JSON.stringify(r));

r = await call("GET", `/api/vaults/${vault}/state`);
check("state now shows the spend and the lower balance", r.body.balance === String(MUSDC / 2n) && r.body.rules?.[0]?.spent === String(MUSDC / 2n), JSON.stringify(r.body));

await tx.removeRule({ source, vault, payee: PAYEE, sign });
r = await call("GET", `/api/vaults/${vault}/state`);
check("after removing the rule on-chain, state no longer lists it", r.status === 200 && r.body.rules.length === 0, JSON.stringify(r.body));

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
