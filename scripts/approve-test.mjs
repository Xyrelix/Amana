// Integration check for the sender's approval flow (IMPLEMENTATION.md sections 7 and 8).
// Run from the repo root with the dev server up:
//   VAULT=C... PAYEE=G... SENDER_SECRET=S... RECIPIENT_SECRET=S... \
//   WRONG_FN_TX=<sender tx that is not approve_once> FOREIGN_TX=<tx sent by someone else> \
//   node scripts/approve-test.mjs
// PAYEE needs a MUSDC trustline (the final payment goes to it). Spends 1 MUSDC from the vault.
import { createRequire } from "node:module";

process.loadEnvFile(".env");
const { Keypair } = createRequire(new URL("../web/package.json", import.meta.url))("@stellar/stellar-sdk");
const { approveOnChain } = await import("../web/lib/vault-tx.ts");

const API = process.env.API_URL ?? "http://127.0.0.1:3000";
const { VAULT, PAYEE, SENDER_SECRET, RECIPIENT_SECRET, WRONG_FN_TX, FOREIGN_TX } = process.env;
for (const [k, v] of Object.entries({ VAULT, PAYEE, SENDER_SECRET, RECIPIENT_SECRET })) if (!v) throw new Error(`${k} is required`);
const sender = Keypair.fromSecret(SENDER_SECRET);
const recipient = Keypair.fromSecret(RECIPIENT_SECRET);
const MUSDC = 10_000_000n;

const call = async (method, path, body) => {
  const res = await fetch(API + path, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const newRequest = (amount) => call("POST", "/api/requests", { vault: VAULT, payee: PAYEE, amount: String(amount), note: "approve-test" }).then((r) => r.body.id);
const patch = (id, body) => call("PATCH", `/api/requests/${id}`, body);

let failed = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : "  -> " + detail}`); if (!ok) failed++; };

const amount = 1n * MUSDC;
const a = await newRequest(amount);
const b = await newRequest(2n * MUSDC);

let r = await patch(a, { status: "approved" });
check("approving without a transaction hash is refused", r.status === 400, JSON.stringify(r));

r = await patch(a, { status: "used" });
check("a client cannot mark a request used", r.status === 400, JSON.stringify(r));

if (WRONG_FN_TX) {
  r = await patch(a, { status: "approved", txHash: WRONG_FN_TX });
  check("a sender transaction for a different function is refused", r.status === 400 && /approve_once|approve this payment/.test(r.body.error), JSON.stringify(r));
}
if (FOREIGN_TX) {
  r = await patch(a, { status: "approved", txHash: FOREIGN_TX });
  check("a transaction sent by someone else is refused", r.status === 400, JSON.stringify(r));
}
r = await patch(a, { status: "approved", txHash: "0".repeat(64) });
check("an unknown transaction hash is refused", r.status === 400 && /not found/.test(r.body.error), JSON.stringify(r));

// The real thing: the sender approves on-chain (signed with the sender's key), as the wallet would.
const hash = await approveOnChain({
  vault: VAULT, payee: PAYEE, amount: String(amount), source: sender.publicKey(),
  sign: async (xdr) => {
    const { TransactionBuilder } = createRequire(new URL("../web/package.json", import.meta.url))("@stellar/stellar-sdk");
    const tx = TransactionBuilder.fromXDR(xdr, process.env.NEXT_PUBLIC_NETWORK_PASSPHRASE);
    tx.sign(sender);
    return tx.toXDR();
  },
});
check("approveOnChain returns a confirmed transaction hash", /^[0-9a-f]{64}$/.test(hash), hash);

r = await patch(b, { status: "approved", txHash: hash });
check("that approval is refused for a request with a different amount", r.status === 400 && /does not approve this payment/.test(r.body.error), JSON.stringify(r));

r = await patch(a, { status: "approved", txHash: hash });
check("the matching request is approved and records the transaction", r.status === 200 && r.body.status === "approved" && r.body.approval_tx === hash, JSON.stringify(r));

const c = await newRequest(amount);
r = await patch(c, { status: "approved", txHash: hash });
check("the same approval cannot back a second request", r.status === 409 && /already used/.test(r.body.error), JSON.stringify(r));

// Declining needs the sender's SEP-53 signature over a message naming this request and vault.
const declineMessage = (id) => `Amana: decline request ${id} in vault ${VAULT}`;
const b64 = (bytes) => Buffer.from(bytes).toString("base64");
const d = await newRequest(amount);
r = await patch(c, { status: "declined" });
check("declining without a signature is refused", r.status === 400, JSON.stringify(r));
r = await patch(c, { status: "declined", signature: b64(Keypair.random().signMessage(declineMessage(c))) });
check("declining with someone else's signature is refused", r.status === 401, JSON.stringify(r));
r = await patch(c, { status: "declined", signature: b64(sender.signMessage(declineMessage(d))) });
check("the sender's signature for a different request is refused", r.status === 401, JSON.stringify(r));
const sigC = b64(sender.signMessage(declineMessage(c)));
r = await patch(c, { status: "declined", signature: sigC });
check("the sender's signature for this request declines it", r.status === 200 && r.body.status === "declined", JSON.stringify(r));
r = await patch(c, { status: "declined", signature: sigC });
check("replaying that signature changes nothing", r.status === 409, JSON.stringify(r));

// The approval is real on-chain: the recipient's payment now goes through the vault, once.
const t = { vault: VAULT, payee: PAYEE, amount: String(amount) };
const prep = (await call("POST", "/api/relay/prepare", t)).body;
const signatureHex = Buffer.from(recipient.sign(Buffer.from(prep.payloadHex, "hex"))).toString("hex");
r = await call("POST", "/api/relay/transfer", { ...t, nonce: prep.nonce, validUntilLedger: prep.validUntilLedger, signatureHex, requestId: a });
check("the recipient's payment succeeds using the approval", r.status === 200 && /^[0-9a-f]{64}$/.test(r.body.hash ?? ""), JSON.stringify(r));
check("and the request is marked used", (await call("GET", `/api/requests/${a}`)).body.status === "used");

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
