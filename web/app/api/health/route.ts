import { NextResponse } from "next/server";
import { ping } from "@/lib/server/db";

// Liveness plus a database check: 503 when Postgres is missing or unreachable.
export async function GET() {
  try {
    await ping();
    return NextResponse.json({ ok: true, db: true });
  } catch (e) {
    console.error("health: database check failed", e);
    return NextResponse.json({ ok: false, db: false }, { status: 503 });
  }
}
