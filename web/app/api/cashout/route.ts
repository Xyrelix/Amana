import { NextResponse } from "next/server";
import { anchorFromEnv } from "@/lib/server/anchor";
import { G_ADDR, INT, json, route, str } from "@/lib/server/http";

export const POST = route(async (req: Request) => {
  const body = await json(req);
  const account = str(body.account, "account", G_ADDR);
  const asset = str(body.asset, "asset", /^[A-Za-z0-9]{1,12}$/);
  const amount = str(body.amount, "amount", INT);
  return NextResponse.json(await anchorFromEnv().startWithdrawal({ account, asset, amount }), { status: 201 });
});
