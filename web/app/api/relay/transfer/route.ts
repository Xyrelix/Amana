import { NextResponse } from "next/server";
import { getRequest, getVault, logRelayAttempt, relayUsage, setRelayFee, transitionRequest } from "@/lib/server/db";
import { ADDR, HttpError, INT, VAULT_ID, json, route, str } from "@/lib/server/http";
import { PolicyError, submitTransfer } from "@/lib/server/relayer";

export const runtime = "nodejs";
export const maxDuration = 60; // simulate + submit + poll for the result

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// The relayer pays fees for recipients, so it limits what any one vault can make it spend.
// Overridable per deployment; read on each request so a restart isn't needed to change them.
// ponytail: usage is read before the attempt is logged, so two simultaneous requests can each
// pass the last free slot; use a row lock or a counter if exact limits ever matter.
function limits() {
  const n = (k: string, d: number) => Number(process.env[k] ?? d);
  return {
    perHour: n("RELAY_MAX_PER_HOUR", 30), // payment attempts per vault, refusals included
    maxFeePerTx: BigInt(n("RELAY_MAX_FEE_PER_TX", 1_000_000)), // stroops: 0.1 XLM
    dailyFeeCap: BigInt(n("RELAY_DAILY_FEE_CAP", 20_000_000)), // stroops per vault per 24 h: 2 XLM
  };
}

// Step 2: the recipient's ed25519 signature over the prepared payload. The server rebuilds the
// whole transaction itself, so nothing client-built is ever submitted.
// An optional requestId links the payment to a sender-approved request and marks it used.
export const POST = route(async (req: Request) => {
  const body = await json(req);
  const vault = str(body.vault, "vault", VAULT_ID);
  const payee = str(body.payee, "payee", ADDR);
  const amount = str(body.amount, "amount", INT);
  const nonce = str(body.nonce, "nonce", /^[0-9]{1,19}$/);
  if (BigInt(nonce) >= 1n << 63n) throw new HttpError(400, "invalid nonce"); // must fit a signed 64-bit int
  const signatureHex = str(body.signatureHex, "signatureHex", /^[0-9a-f]{128}$/i);
  const validUntilLedger = Number(body.validUntilLedger);
  if (!Number.isInteger(validUntilLedger) || validUntilLedger <= 0) throw new HttpError(400, "invalid validUntilLedger");

  if (!(await getVault(vault))) throw new HttpError(404, "vault not found");

  let requestId: number | undefined;
  if (body.requestId !== undefined) {
    requestId = Number(body.requestId);
    const r = Number.isInteger(requestId) ? await getRequest(requestId) : undefined;
    if (!r) throw new HttpError(404, "request not found");
    if (r.vault !== vault || r.payee !== payee || r.amount !== amount)
      throw new HttpError(400, "payment does not match the approved request");
    if (r.status !== "approved") throw new HttpError(409, `request is ${r.status}, not approved`);
  }

  const limit = limits();
  const now = Date.now();
  const usage = await relayUsage(vault, now - HOUR, now - DAY);
  if (usage.attempts >= limit.perHour)
    throw new HttpError(429, "Too many payments from this vault in the last hour. Try again later.", "RateLimited");
  const attempt = await logRelayAttempt(vault, now);

  // Checked after simulation, before the relayer signs: a payment over a cap costs nothing.
  const budget = async (fee: bigint) => {
    if (fee > limit.maxFeePerTx)
      throw new HttpError(422, "This payment needs a higher network fee than the relayer will pay.", "FeeTooHigh");
    if (usage.fees + fee > limit.dailyFeeCap)
      throw new HttpError(429, "This vault has used today's fee allowance. Try again tomorrow.", "FeeCap");
    await setRelayFee(attempt, fee);
  };

  try {
    const { hash } = await submitTransfer({ vault, payee, amount, nonce, validUntilLedger, signatureHex }, { budget });
    if (requestId !== undefined) await transitionRequest(requestId, "approved", "used");
    return NextResponse.json({ hash });
  } catch (err) {
    // The vault refused the payment: tell the recipient why, in plain language.
    if (err instanceof PolicyError) throw new HttpError(422, err.reason, err.code);
    throw err;
  }
});
