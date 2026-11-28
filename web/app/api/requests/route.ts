import { NextResponse } from "next/server";
import { addRequest, getVault, listRequests, type RequestStatus } from "@/lib/server/db";
import { ADDR, HttpError, INT, VAULT_ID, json, route, str } from "@/lib/server/http";

export const POST = route(async (req: Request) => {
  const body = await json(req);
  const vault = str(body.vault, "vault", VAULT_ID);
  const payee = str(body.payee, "payee", ADDR);
  const amount = str(body.amount, "amount", INT);
  const note = typeof body.note === "string" ? body.note.slice(0, 280) : null;
  if (!(await getVault(vault))) throw new HttpError(404, "vault not found");
  return NextResponse.json(await addRequest(vault, payee, amount, note), { status: 201 });
});

export const GET = route(async (req: Request) => {
  const q = new URL(req.url).searchParams;
  const vault = str(q.get("vault"), "vault", VAULT_ID);
  const status = q.get("status");
  if (status !== null && !["pending", "approved", "declined", "used"].includes(status))
    throw new HttpError(400, "invalid status");
  return NextResponse.json(await listRequests(vault, (status as RequestStatus | null) ?? undefined));
});
