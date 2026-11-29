import { Keypair } from "@stellar/stellar-sdk";
import { NextResponse } from "next/server";
import { declineMessage } from "@/lib/api";
import { getRequest, getVault, transitionRequest } from "@/lib/server/db";
import { HttpError, json, route, str } from "@/lib/server/http";
import { verifyApproval } from "@/lib/server/verify-approval";

export const runtime = "nodejs";
export const maxDuration = 30;

type Ctx = { params: Promise<{ id: string }> };

export const GET = route(async (_req: Request, { params }: Ctx) => {
  const request = await getRequest(Number((await params).id));
  if (!request) throw new HttpError(404, "request not found");
  return NextResponse.json(request);
});

// pending -> approved | declined, by the vault's sender only. Both need proof from the sender's
// wallet: approving, the hash of their own on-chain approve_once transaction (checked against the
// ledger); declining, a SEP-53 signature over declineMessage(id, vault) (checked against their key).
// "used" is set only by the relay route after a payment settles, never by a client.
export const PATCH = route(async (req: Request, { params }: Ctx) => {
  const id = Number((await params).id);
  const body = await json(req);
  const to = body.status;
  if (!Number.isInteger(id) || (to !== "approved" && to !== "declined")) throw new HttpError(400, "invalid status");

  const request = await getRequest(id);
  if (!request) throw new HttpError(404, "request not found");
  if (request.status !== "pending") throw new HttpError(409, `request is ${request.status}, not pending`);

  const vault = await getVault(request.vault);
  if (!vault) throw new HttpError(404, "vault not found");

  let txHash: string | undefined;
  if (to === "approved") {
    txHash = str(body.txHash, "txHash", /^[0-9a-f]{64}$/i).toLowerCase();
    await verifyApproval(txHash, { vault: request.vault, payee: request.payee, amount: request.amount, sender: vault.sender });
  } else {
    const sig = Buffer.from(str(body.signature, "signature", /^[A-Za-z0-9+/]{86}==$/), "base64");
    let valid = false;
    try {
      valid = Keypair.fromPublicKey(vault.sender).verifyMessage(declineMessage(id, request.vault), sig);
    } catch {
      valid = false;
    }
    if (!valid) throw new HttpError(401, "only the vault's sender can decline this request");
  }

  try {
    const updated = await transitionRequest(id, "pending", to, txHash);
    if (!updated) throw new HttpError(409, "request is no longer pending");
    return NextResponse.json(updated);
  } catch (err) {
    if ((err as { code?: string }).code === "23505") throw new HttpError(409, "that approval was already used for another request");
    throw err;
  }
});
