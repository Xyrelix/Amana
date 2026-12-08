import { Account, Asset, Horizon, Keypair, NotFoundError, Operation, StrKey, TransactionBuilder } from "@stellar/stellar-sdk";
import { HttpError } from "./http";

// Sponsored onboarding for the recipient's own Stellar account: the one the allowance rule pays
// and cash-out starts from. Its address is the recipient's signing key, so it comes from the
// vault, never from the client. The relayer creates the account with a 0 XLM balance, adds the
// MUSDC trustline, and sponsors both reserves; the recipient signs once and never holds XLM.
//
// Same two stateless steps as the payment relayer:
//   prepareOnboard -> { sequence, maxTime, create, trust, txHashHex }   (recipient signs txHashHex)
//   submitOnboard  -> rebuilds the identical transaction from those fields, checks the signature,
//                     adds the relayer's, and submits. No client-built XDR is ever accepted.

const FEE = "1000"; // stroops per operation, at most 4 operations
const WINDOW = 300; // seconds the recipient has to sign

export interface Plan { create: boolean; trust: boolean }
export interface OnboardStatus { account: string; ready: boolean; balance: string | null }
export interface Prepared extends Plan { sequence: string; maxTime: number; txHashHex: string }

function env() {
  const need = (k: string) => {
    const v = process.env[k];
    if (!v) throw new Error(`${k} is not set`);
    return v;
  };
  const [code, issuer] = need("NEXT_PUBLIC_SETTLEMENT_ASSET").split(":"); // "MUSDC:G…"
  return {
    horizon: new Horizon.Server(need("HORIZON_URL")),
    passphrase: need("NETWORK_PASSPHRASE"),
    relayer: Keypair.fromSecret(need("RELAYER_SECRET")),
    asset: new Asset(code, issuer),
  };
}

// The vault stores the recipient's ed25519 key as hex; as a Stellar account it's the G address.
export const accountOf = (recipientKeyHex: string) => StrKey.encodeEd25519PublicKey(Buffer.from(recipientKeyHex, "hex"));

async function inspect(e: ReturnType<typeof env>, account: string) {
  try {
    const acct = await e.horizon.loadAccount(account);
    const line = acct.balances.find(
      (b) => "asset_code" in b && b.asset_code === e.asset.code && b.asset_issuer === e.asset.issuer,
    );
    return { plan: { create: false, trust: !line }, balance: line?.balance ?? null };
  } catch (err) {
    if (err instanceof NotFoundError) return { plan: { create: true, trust: true }, balance: null };
    throw err;
  }
}

function build(e: ReturnType<typeof env>, account: string, p: Plan & { sequence: string; maxTime: number }) {
  const source = new Account(e.relayer.publicKey(), (BigInt(p.sequence) - 1n).toString());
  const b = new TransactionBuilder(source, {
    fee: FEE, networkPassphrase: e.passphrase, timebounds: { minTime: 0, maxTime: p.maxTime },
  }).addOperation(Operation.beginSponsoringFutureReserves({ sponsoredId: account }));
  if (p.create) b.addOperation(Operation.createAccount({ destination: account, startingBalance: "0" }));
  if (p.trust) b.addOperation(Operation.changeTrust({ asset: e.asset, source: account }));
  return b.addOperation(Operation.endSponsoringFutureReserves({ source: account })).build();
}

export async function onboardStatus(account: string): Promise<OnboardStatus> {
  const { plan, balance } = await inspect(env(), account);
  return { account, ready: !plan.create && !plan.trust, balance };
}

// null when the account already exists with a trustline: nothing to do.
export async function prepareOnboard(account: string): Promise<Prepared | null> {
  const e = env();
  const { plan } = await inspect(e, account);
  if (!plan.create && !plan.trust) return null;
  // ponytail: the relayer's sequence number is shared with payments, so a payment between
  // prepare and submit makes this fail with tx_bad_seq; the recipient just taps again.
  const sequence = (BigInt((await e.horizon.loadAccount(e.relayer.publicKey())).sequence) + 1n).toString();
  const maxTime = Math.floor(Date.now() / 1000) + WINDOW;
  const tx = build(e, account, { ...plan, sequence, maxTime });
  return { ...plan, sequence, maxTime, txHashHex: Buffer.from(tx.hash()).toString("hex") };
}

export async function submitOnboard(
  account: string,
  p: Plan & { sequence: string; maxTime: number; signatureHex: string },
): Promise<{ hash: string }> {
  const e = env();
  if (!p.create && !p.trust) throw new HttpError(400, "nothing to set up");
  if (p.maxTime < Date.now() / 1000) throw new HttpError(409, "This setup request expired. Try again.", "Expired");
  const tx = build(e, account, p);
  const sig = Buffer.from(p.signatureHex, "hex");
  if (!Keypair.fromPublicKey(account).verify(tx.hash(), sig))
    throw new HttpError(400, "The setup wasn't signed with the recipient's key.", "BadSignature");
  tx.addSignature(account, sig.toString("base64"));
  tx.sign(e.relayer);
  try {
    const res = await e.horizon.submitTransaction(tx);
    return { hash: res.hash };
  } catch (err) {
    const codes = (err as { response?: { data?: { extras?: { result_codes?: { transaction?: string; operations?: string[] } } } } })
      .response?.data?.extras?.result_codes;
    if (codes?.transaction === "tx_bad_seq" || codes?.transaction === "tx_too_late")
      throw new HttpError(409, "The network moved on while you were signing. Try again.", "Retry");
    if (codes) throw new Error("account setup failed: " + JSON.stringify(codes));
    throw err;
  }
}
