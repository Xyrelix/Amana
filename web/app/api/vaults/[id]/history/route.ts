import { NextResponse } from "next/server";
import { getVault, listEvents } from "@/lib/server/db";
import { HttpError, VAULT_ID, route, str } from "@/lib/server/http";
import { indexVault } from "@/lib/server/indexer";

export const runtime = "nodejs";
export const maxDuration = 60; // a vault's first pass can page through several ledger slices

// The vault's money movements, newest first. Each call first catches the index up with the chain.
// If the chain can't be reached, it still answers from what is already stored, and says so.
export const GET = route(async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const id = str((await params).id, "id", VAULT_ID);
  const vault = await getVault(id);
  if (!vault) throw new HttpError(404, "vault not found");
  let stale = false;
  try {
    await indexVault(id, vault.created_at);
  } catch (err) {
    console.error("indexing failed", err);
    stale = true;
  }
  return NextResponse.json({ events: await listEvents(id), stale });
});
