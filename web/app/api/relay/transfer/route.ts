import { NextResponse } from "next/server";
import { getRequest, getVault, transitionRequest } from "@/lib/server/db";
import { ADDR, HttpError, INT, VAULT_ID, json, route, str } from "@/lib/server/http";
import { PolicyError, submitTransfer } from "@/lib/server/relayer";

export const runtime = "nodejs";
export const maxDuration = 60; // simulate + submit + poll for the result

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

  try {
    const { hash } = await submitTransfer({ vault, payee, amount, nonce, validUntilLedger, signatureHex });
    if (requestId !== undefined) await transitionRequest(requestId, "approved", "used");
    return NextResponse.json({ hash });
  } catch (err) {
    // The vault refused the payment: tell the recipient why, in plain language.
    if (err instanceof PolicyError) throw new HttpError(422, err.reason, err.code);
    throw err;
  }
});
