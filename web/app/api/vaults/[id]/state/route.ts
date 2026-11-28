import { NextResponse } from "next/server";
import { getVault, listPayees } from "@/lib/server/db";
import { vaultState } from "@/lib/server/chain-read";
import { HttpError, VAULT_ID, route, str } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 30;

// Live vault state read from the chain: token balance, and each rule with how much is spent this period.
export const GET = route(async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const id = str((await params).id, "id", VAULT_ID);
  if (!(await getVault(id))) throw new HttpError(404, "vault not found");
  return NextResponse.json(await vaultState(id, await listPayees(id)));
});
