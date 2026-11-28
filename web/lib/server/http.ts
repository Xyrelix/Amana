import { NextResponse } from "next/server";

export class HttpError extends Error {
  // `code` is a stable machine-readable reason the UI can switch on (e.g. "OverCap").
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

export const ADDR = /^[GC][A-Z2-7]{55}$/;
export const VAULT_ID = /^C[A-Z2-7]{55}$/;
export const G_ADDR = /^G[A-Z2-7]{55}$/;
export const INT = /^[1-9][0-9]{0,37}$/; // positive integer, fits i128
export const HEX32 = /^[0-9a-f]{64}$/i;

// ponytail: format check only, not the strkey checksum
export function str(v: unknown, name: string, re: RegExp): string {
  if (typeof v !== "string" || !re.test(v)) throw new HttpError(400, `invalid ${name}`);
  return v;
}

export async function json(req: Request): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    return body && typeof body === "object" ? body : {};
  } catch {
    throw new HttpError(400, "invalid JSON");
  }
}

// Wraps a route handler so HttpError becomes a clean JSON response.
export function route<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      if (err instanceof HttpError)
        return NextResponse.json({ error: err.message, ...(err.code && { code: err.code }) }, { status: err.status });
      console.error(err);
      return NextResponse.json({ error: "internal error" }, { status: 500 });
    }
  };
}
