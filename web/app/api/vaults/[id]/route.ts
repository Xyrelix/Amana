import { NextResponse } from "next/server";
import { getVault } from "@/lib/server/db";
import { HttpError, route } from "@/lib/server/http";

// ponytail: rules, balance and spent-per-rule come from chain reads (rule_of/spent_of); add with the relayer's RPC client
export const GET = route(async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const vault = await getVault((await params).id);
  if (!vault) throw new HttpError(404, "vault not found");
  return NextResponse.json(vault);
});
