// Seeds a ready-to-present demo on testnet. Run it again to reset: every run creates a fresh
// vault (the console lists the newest first), so each rehearsal starts from the same state.
//
//   node scripts/demo-seed.mjs            (repo root; needs .env from deploy-testnet.sh,
//                                          the stellar CLI, and the app running)
//
// Env (all optional): API_URL (default http://127.0.0.1:3000), SENDER_MUSDC (target wallet
// balance, default 1000), VAULT_MUSDC (amount to put in the vault, default 600).
//
// What it does:
//   1. Makes sure the CLI identities exist and are funded: sender, school, landlord, shop (shop
//      has no rule: it's the "refused, ask the sender, approve" beat). The recipient is a fresh,
//      unfunded key every run, so the demo can show "Set up my account" with no XLM.
//   2. Gives school, landlord, shop and the sender a MUSDC trustline, and tops the sender up to SENDER_MUSDC.
//   3. Deploys and initializes a vault for the recipient's key, registers it through the API
//      (the same ledger-verified path as the console), adds three rules and funds it.
//   4. Prints the links and addresses the demo script needs.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

process.loadEnvFile(".env");
const { Keypair, TransactionBuilder } = createRequire(new URL("../web/package.json", import.meta.url))("@stellar/stellar-sdk");
const vt = await import("../web/lib/vault-tx.ts");

const API = process.env.API_URL ?? "http://127.0.0.1:3000";
const HORIZON = process.env.HORIZON_URL ?? "https://horizon-testnet.stellar.org";
const PASS = process.env.NETWORK_PASSPHRASE;
const TOKEN = process.env.TOKEN_ID;
const WASM = process.env.VAULT_WASM_HASH;
for (const [k, v] of Object.entries({ NETWORK_PASSPHRASE: PASS, TOKEN_ID: TOKEN, VAULT_WASM_HASH: WASM }))
  if (!v) throw new Error(`${k} is missing from .env: run scripts/deploy-testnet.sh first`);

const STROOPS = 10_000_000n;
const musdc = (n) => BigInt(n) * STROOPS;
const SENDER_TARGET = musdc(process.env.SENDER_MUSDC ?? 1000);
const VAULT_AMOUNT = musdc(process.env.VAULT_MUSDC ?? 600);

const cli = (...args) => execFileSync("stellar", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const step = (msg) => console.log(`- ${msg}`);

// ---- 1. Identities ---------------------------------------------------------------------------

const exists = (name) => { try { cli("keys", "address", name); return true; } catch { return false; } };
const address = (name) => cli("keys", "address", name);
const secret = (name) => cli("keys", "secret", name);

async function account(g) {
  const res = await fetch(`${HORIZON}/accounts/${g}`);
  return res.status === 404 ? null : res.json();
}

async function ensureFunded(name) {
  if (!exists(name)) {
    cli("keys", "generate", name, "--network", "testnet", "--fund");
    return step(`created and funded ${name}`);
  }
  if (!(await account(address(name)))) {
    cli("keys", "fund", name, "--network", "testnet");
    step(`funded ${name}`);
  }
}

if (!exists("issuer")) throw new Error("No 'issuer' identity: run scripts/deploy-testnet.sh first");
for (const name of ["sender", "school", "landlord", "shop"]) await ensureFunded(name);
// Overwrites the previous run's recipient: it was only ever used for that run's vault.
cli("keys", "generate", "recipient", "--overwrite");
step("created a fresh recipient key (no XLM, no account yet)");

// ---- 2. Trustlines and the sender's MUSDC ----------------------------------------------------

const issuer = address("issuer");
const musdcBalance = (acct) =>
  acct?.balances?.find((b) => b.asset_code === "MUSDC" && b.asset_issuer === issuer);

for (const name of ["sender", "school", "landlord", "shop"]) {
  if (!musdcBalance(await account(address(name)))) {
    cli("tx", "new", "change-trust", "--source", name, "--line", `MUSDC:${issuer}`, "--network", "testnet");
    step(`added a MUSDC trustline for ${name}`);
  }
}

const sender = Keypair.fromSecret(secret("sender"));
const source = sender.publicKey();
const have = BigInt(Math.round(Number(musdcBalance(await account(source))?.balance ?? 0) * 1e7));
if (have < SENDER_TARGET) {
  cli("contract", "invoke", "--id", TOKEN, "--source", "issuer", "--network", "testnet", "--",
    "mint", "--to", source, "--amount", String(SENDER_TARGET - have));
  step(`topped the sender up to ${SENDER_TARGET / STROOPS} MUSDC`);
}

// ---- 3. A fresh vault --------------------------------------------------------------------------

const health = await fetch(`${API}/api/health`).catch(() => null);
if (!health?.ok) throw new Error(`The app isn't reachable at ${API}: start it first (npm start or npm run dev in web/)`);

const sign = async (xdr) => { const t = TransactionBuilder.fromXDR(xdr, PASS); t.sign(sender); return t.toXDR(); };
const recipient = Keypair.fromSecret(secret("recipient"));
const recipientKeyHex = Buffer.from(recipient.rawPublicKey()).toString("hex");

const { vault } = await vt.deployVault({ source, wasmHash: WASM, sign });
step(`deployed vault ${vault}`);
const { hash: initTx } = await vt.initVault({ source, vault, recipientKeyHex, token: TOKEN, sign });

const post = async (path, body) => {
  const res = await fetch(API + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path} failed (${res.status}): ${out.error ?? "unknown error"}`);
  return out;
};
await post("/api/vaults", { id: vault, sender: source, recipientKey: recipientKeyHex, initTx });
step("initialized and registered it (verified against the ledger)");

const rules = [
  { label: "School fees", category: "school_fees", payee: address("school"), cap: 500, period: 7_776_000, every: "per term" },
  { label: "Rent", category: "rent", payee: address("landlord"), cap: 400, period: 2_592_000, every: "per month" },
  { label: "Weekly allowance", category: "allowance", payee: recipient.publicKey(), cap: 50, period: 604_800, every: "per week" },
];
for (const r of rules) {
  await vt.setRule({ source, vault, payee: r.payee, category: r.category, cap: String(musdc(r.cap)), period: r.period, sign });
  await post(`/api/vaults/${vault}/payees`, { payee: r.payee });
  step(`rule: ${r.label}, up to ${r.cap} MUSDC ${r.every}`);
}

await vt.fundVault({ source, token: TOKEN, vault, amount: String(VAULT_AMOUNT), sign });
step(`funded the vault with ${VAULT_AMOUNT / STROOPS} MUSDC`);

const state = await (await fetch(`${API}/api/vaults/${vault}/state`)).json();
if (state.rules?.length !== rules.length || state.balance !== String(VAULT_AMOUNT))
  throw new Error("The vault's on-chain state doesn't match what was seeded: " + JSON.stringify(state));

// ---- 4. What the presenter needs -------------------------------------------------------------

console.log(`
Demo ready (checked on-chain: ${state.rules.length} rules, ${VAULT_AMOUNT / STROOPS} MUSDC).

Sender console     ${API.replace("127.0.0.1", "localhost")}/sender/vault/${vault}
  Freighter must be on Testnet with the sender's key: stellar keys secret sender
  Sender address   ${source}

Recipient page     ${API.replace("127.0.0.1", "localhost")}/recipient?vault=${vault}
  Import this key in the recipient's browser profile: stellar keys secret recipient
  The recipient has no account yet: tap "Set up my account" (sponsored, no XLM) before
  paying the weekly allowance to it.

Addresses to type during the demo
  School           ${address("school")}   allowed, 500 per term
  Landlord         ${address("landlord")}   allowed, 400 per month
  Shop             ${address("shop")}   no rule: refused, then ask the sender
`);
