import { NextResponse } from "next/server";
import { addVault, listVaultsBySender } from "@/lib/server/db";
import { G_ADDR, HEX32, HttpError, VAULT_ID, json, route, str } from "@/lib/server/http";
import { verifyVaultInit } from "@/lib/server/verify-vault";

export const runtime = "nodejs";
export const maxDuration = 30;

// A sender's vaults, newest first.
export const GET = route(async (req: Request) => {
  const sender = str(new URL(req.url).searchParams.get("sender"), "sender", G_ADDR);
  return NextResponse.json(await listVaultsBySender(sender));
});

// Registers a vault the sender just created. `initTx` is the hash of the sender's own init
// transaction; it is checked against the ledger, so a vault can't be registered with a sender or
// recipient key it doesn't really have.
export const POST = route(async (req: Request) => {
  const body = await json(req);
  const id = str(body.id, "id", VAULT_ID);
  const sender = str(body.sender, "sender", G_ADDR);
  const recipientKey = str(body.recipientKey, "recipientKey", HEX32).toLowerCase();
  const initTx = str(body.initTx, "initTx", /^[0-9a-f]{64}$/i).toLowerCase();
  await verifyVaultInit(initTx, { vault: id, sender, recipientKey });
  const vault = await addVault(id, sender, recipientKey);
  if (!vault) throw new HttpError(409, "vault already registered");
  return NextResponse.json(vault, { status: 201 });
});
