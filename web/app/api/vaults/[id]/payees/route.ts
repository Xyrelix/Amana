import { NextResponse } from "next/server";
import { addPayee, getVault } from "@/lib/server/db";
import { ADDR, HttpError, VAULT_ID, json, route, str } from "@/lib/server/http";

export const runtime = "nodejs";

// Remembers a payee so the vault page can look its rule up on-chain.
// ponytail: unauthenticated, but harmless: an indexed payee only shows up if the vault really has
// a rule for it on-chain. Add a verified tx hash if spam in this list ever matters.
export const POST = route(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const id = str((await params).id, "id", VAULT_ID);
  const payee = str((await json(req)).payee, "payee", ADDR);
  if (!(await getVault(id))) throw new HttpError(404, "vault not found");
  await addPayee(id, payee);
  return NextResponse.json({ ok: true }, { status: 201 });
});
