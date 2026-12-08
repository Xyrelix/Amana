// Integration check for sponsored onboarding (INTEGRATION.md section 8), against testnet and a
// running server. Run from the repo root:
//   SENDER_SECRET=S... node scripts/onboard-test.mjs        (API_URL defaults to http://127.0.0.1:3000)
// Makes a brand-new recipient key that never receives XLM, deploys a vault for it with an allowance
// rule to that key's own account, has the relayer set the account up, then pays 1 MUSDC into it.
// Spends 1 MUSDC of the sender's balance; the relayer locks 1.5 XLM of reserves.
import { createRequire } from "node:module";

process.loadEnvFile(".env");
const { Keypair, TransactionBuilder } = createRequire(new URL("../web/package.json", import.meta.url))("@stellar/stellar-sdk");
const tx = await import("../web/lib/vault-tx.ts");

const API = process.env.API_URL ?? "http://127.0.0.1:3000";
const HORIZON = process.env.HORIZON_URL ?? "https://horizon-testnet.stellar.org";
const PASS = process.env.NETWORK_PASSPHRASE;
if (!process.env.SENDER_SECRET) throw new Error("SENDER_SECRET is required");
const sender = Keypair.fromSecret(process.env.SENDER_SECRET);
const source = sender.publicKey();
const recipient = Keypair.random(); // never funded: the point of the test
const keyHex = Buffer.from(recipient.rawPublicKey()).toString("hex");
const hex = (b) => Buffer.from(b).toString("hex");
const sign = async (xdr) => { const t = TransactionBuilder.fromXDR(xdr, PASS); t.sign(sender); return t.toXDR(); };

const call = async (method, path, body) => {
  const res = await fetch(API + path, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
let failed = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : "  -> " + JSON.stringify(detail)}`); if (!ok) failed++; };

// A vault for the new key, with a 10 MUSDC weekly allowance to the key's own account.
const { vault } = await tx.deployVault({ source, wasmHash: process.env.VAULT_WASM_HASH, sign });
const { hash: initTx } = await tx.initVault({ source, vault, recipientKeyHex: keyHex, token: process.env.TOKEN_ID, sign });
const reg = await call("POST", "/api/vaults", { id: vault, sender: source, recipientKey: keyHex, initTx });
if (reg.status !== 201 && reg.status !== 200) throw new Error("registering the vault failed: " + JSON.stringify(reg));
await tx.setRule({ source, vault, payee: recipient.publicKey(), category: "allowance", cap: String(10n * 10_000_000n), period: 604_800, sign });
await call("POST", `/api/vaults/${vault}/payees`, { payee: recipient.publicKey() });
await tx.fundVault({ source, token: process.env.TOKEN_ID, vault, amount: "10000000", sign });
console.log(`vault ${vault}, recipient account ${recipient.publicKey()}`);

const path = `/api/vaults/${vault}/account`;
let r = await call("GET", path);
check("a new recipient's account is reported as not set up", r.status === 200 && r.body.ready === false && r.body.account === recipient.publicKey(), r);

r = await call("GET", "/api/vaults/CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/account");
check("an unknown vault is refused", r.status === 404, r);

const prep = (await call("POST", path, {})).body;
check("prepare plans a sponsored create and trustline", prep.create === true && prep.trust === true && /^[0-9a-f]{64}$/.test(prep.txHashHex), prep);
const { create, trust, sequence, maxTime } = prep;

r = await call("POST", path, { create, trust, sequence, maxTime, signatureHex: hex(Keypair.random().sign(Buffer.from(prep.txHashHex, "hex"))) });
check("a signature from another key is refused", r.status === 400 && r.body.code === "BadSignature", r);

r = await call("POST", path, { create, trust: false, sequence, maxTime, signatureHex: hex(recipient.sign(Buffer.from(prep.txHashHex, "hex"))) });
check("a signature for a different plan is refused", r.status === 400 && r.body.code === "BadSignature", r);

r = await call("POST", path, { create, trust, sequence, maxTime, signatureHex: hex(recipient.sign(Buffer.from(prep.txHashHex, "hex"))) });
check("the recipient's signature sets the account up", r.status === 200 && /^[0-9a-f]{64}$/.test(r.body.hash ?? ""), r);

const acct = await (await fetch(`${HORIZON}/accounts/${recipient.publicKey()}`)).json();
const xlm = acct.balances?.find((b) => b.asset_type === "native");
const musdc = acct.balances?.find((b) => b.asset_code === "MUSDC");
check("the account holds 0 XLM", xlm?.balance === "0.0000000", xlm);
check("it has a MUSDC trustline", !!musdc, acct.balances);
check("both reserves are sponsored", acct.num_sponsored === 3 && !!acct.sponsor, { num_sponsored: acct.num_sponsored, sponsor: acct.sponsor });

r = await call("POST", path, {});
check("preparing again reports it ready", r.body.ready === true, r);

// The allowance now lands in the account, through the gasless relayer.
const p = (await call("POST", "/api/relay/prepare", { vault, payee: recipient.publicKey(), amount: "10000000" })).body;
r = await call("POST", "/api/relay/transfer", {
  vault, payee: recipient.publicKey(), amount: "10000000", nonce: p.nonce, validUntilLedger: p.validUntilLedger,
  signatureHex: hex(recipient.sign(Buffer.from(p.payloadHex, "hex"))),
});
check("the allowance pays into the new account", r.status === 200, r);
r = await call("GET", path);
check("its balance shows 1 MUSDC", r.body.ready === true && Number(r.body.balance) === 1, r);

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
