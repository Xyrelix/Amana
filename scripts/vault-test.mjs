// Exercises every sender action in web/lib/vault-tx.ts on testnet, signed with a plain keypair.
// Run from the repo root:
//   SENDER_SECRET=S... RECIPIENT_KEY_HEX=<64 hex> PAYEE=G... node scripts/vault-test.mjs
// Deploys a new vault, initializes it, adds a rule, funds it with 1 MUSDC, then removes the rule.
// Prints the vault id so the result can be checked independently (e.g. with the stellar CLI).
import { createRequire } from "node:module";

process.loadEnvFile(".env");
const { Keypair, TransactionBuilder } = createRequire(new URL("../web/package.json", import.meta.url))("@stellar/stellar-sdk");
const tx = await import("../web/lib/vault-tx.ts");

const { SENDER_SECRET, RECIPIENT_KEY_HEX, PAYEE } = process.env;
for (const [k, v] of Object.entries({ SENDER_SECRET, RECIPIENT_KEY_HEX, PAYEE })) if (!v) throw new Error(`${k} is required`);
const sender = Keypair.fromSecret(SENDER_SECRET);
const source = sender.publicKey();
const sign = async (xdr) => {
  const t = TransactionBuilder.fromXDR(xdr, process.env.NEXT_PUBLIC_NETWORK_PASSPHRASE);
  t.sign(sender);
  return t.toXDR();
};
const token = process.env.NEXT_PUBLIC_TOKEN_ID;
const MUSDC = 10_000_000n;

const step = async (name, fn) => {
  const r = await fn();
  console.log(`done  ${name}${r?.hash ? "  tx " + r.hash : ""}`);
  return r;
};

const { vault } = await step("deploy vault", () => tx.deployVault({ source, wasmHash: process.env.NEXT_PUBLIC_VAULT_WASM_HASH, sign }));
console.log("VAULT=" + vault);
await step("init", () => tx.initVault({ source, vault, recipientKeyHex: RECIPIENT_KEY_HEX, token, sign }));
await step("set_rule school 300/week", () => tx.setRule({ source, vault, payee: PAYEE, category: "school", cap: String(300n * MUSDC), period: 604800, sign }));
await step("fund 1 MUSDC", () => tx.fundVault({ source, token, vault, amount: String(1n * MUSDC), sign }));
if (process.env.KEEP_RULE !== "1") await step("remove_rule", () => tx.removeRule({ source, vault, payee: PAYEE, sign }));
