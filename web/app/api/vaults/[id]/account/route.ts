import { NextResponse } from "next/server";
import { getVault } from "@/lib/server/db";
import { HttpError, VAULT_ID, json, route, str } from "@/lib/server/http";
import { accountOf, onboardStatus, prepareOnboard, submitOnboard } from "@/lib/server/onboard";

export const runtime = "nodejs";
export const maxDuration = 60;

type Ctx = { params: Promise<{ id: string }> };

// The recipient's own account is derived from the vault's recipient key, so the relayer only ever
// sponsors accounts that belong to a registered vault, and at most once each.
async function accountFor(ctx: Ctx) {
  const id = str((await ctx.params).id, "id", VAULT_ID);
  const v = await getVault(id);
  if (!v) throw new HttpError(404, "vault not found");
  return accountOf(v.recipient_key);
}

// Whether the recipient's account exists with a MUSDC trustline, and its balance.
export const GET = route(async (_req: Request, ctx: Ctx) => NextResponse.json(await onboardStatus(await accountFor(ctx))));

// Without signatureHex: prepare, returning the transaction hash to sign (or { ready: true }).
// With signatureHex and the prepared fields: submit.
export const POST = route(async (req: Request, ctx: Ctx) => {
  const account = await accountFor(ctx);
  const body = await json(req);
  if (body.signatureHex === undefined) {
    const p = await prepareOnboard(account);
    return NextResponse.json(p ? { ready: false, account, ...p } : { ready: true, account });
  }
  const signatureHex = str(body.signatureHex, "signatureHex", /^[0-9a-f]{128}$/i);
  const sequence = str(body.sequence, "sequence", /^[1-9][0-9]{0,18}$/);
  const maxTime = Number(body.maxTime);
  if (!Number.isInteger(maxTime) || maxTime <= 0) throw new HttpError(400, "invalid maxTime");
  if (typeof body.create !== "boolean" || typeof body.trust !== "boolean") throw new HttpError(400, "invalid plan");
  return NextResponse.json(await submitOnboard(account, { create: body.create, trust: body.trust, sequence, maxTime, signatureHex }));
});
