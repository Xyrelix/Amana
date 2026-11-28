import { NextResponse } from "next/server";
import { getRequest, transitionRequest, type RequestStatus } from "@/lib/server/db";
import { HttpError, json, route } from "@/lib/server/http";

type Ctx = { params: Promise<{ id: string }> };

export const GET = route(async (_req: Request, { params }: Ctx) => {
  const request = await getRequest(Number((await params).id));
  if (!request) throw new HttpError(404, "request not found");
  return NextResponse.json(request);
});

// pending -> approved | declined (sender), approved -> used (recipient after paying)
const FROM: Record<string, RequestStatus> = {
  approved: "pending",
  declined: "pending",
  used: "approved",
};

// ponytail: no sender authentication yet; require a signed Freighter message before production
export const PATCH = route(async (req: Request, { params }: Ctx) => {
  const id = Number((await params).id);
  const to = (await json(req)).status;
  const from = typeof to === "string" ? FROM[to] : undefined;
  if (!Number.isInteger(id) || !from) throw new HttpError(400, "invalid status");
  if (!(await getRequest(id))) throw new HttpError(404, "request not found");
  const updated = await transitionRequest(id, from, to as RequestStatus);
  if (!updated) throw new HttpError(409, `request is not ${from}`);
  return NextResponse.json(updated);
});
