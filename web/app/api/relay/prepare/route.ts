import { NextResponse } from "next/server";
import { getVault } from "@/lib/server/db";
import { ADDR, HttpError, INT, VAULT_ID, json, route, str } from "@/lib/server/http";
import { prepareTransfer } from "@/lib/server/relayer";

export const runtime = "nodejs";

// Step 1 of a recipient payment: returns the payload the recipient's key must sign.
export const POST = route(async (req: Request) => {
  const body = await json(req);
  const vault = str(body.vault, "vault", VAULT_ID);
  const payee = str(body.payee, "payee", ADDR);
  const amount = str(body.amount, "amount", INT);
  if (!(await getVault(vault))) throw new HttpError(404, "vault not found");
  return NextResponse.json(await prepareTransfer({ vault, payee, amount }));
});
