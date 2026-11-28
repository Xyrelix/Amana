import { NextResponse } from "next/server";
import { addVault } from "@/lib/server/db";
import { G_ADDR, HEX32, HttpError, VAULT_ID, json, route, str } from "@/lib/server/http";

export const POST = route(async (req: Request) => {
  const body = await json(req);
  const id = str(body.id, "id", VAULT_ID);
  const sender = str(body.sender, "sender", G_ADDR);
  const recipientKey = str(body.recipientKey, "recipientKey", HEX32).toLowerCase();
  const vault = await addVault(id, sender, recipientKey);
  if (!vault) throw new HttpError(409, "vault already registered");
  return NextResponse.json(vault, { status: 201 });
});
