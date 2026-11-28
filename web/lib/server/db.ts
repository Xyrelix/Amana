import postgres from "postgres";

// Any Postgres works (Neon, Supabase, local). DATABASE_URL is required.
// prepare:false keeps this compatible with transaction-mode poolers; max:1 suits serverless.
const g = globalThis as unknown as { __sql?: postgres.Sql; __schema?: Promise<unknown> };

function client(): postgres.Sql {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  return (g.__sql ??= postgres(url, {
    prepare: false,
    max: 1,
    types: { bigint: { to: 20, from: [20], serialize: String, parse: Number } },
  }));
}

// Runs once per server instance; every query goes through here.
async function sql(): Promise<postgres.Sql> {
  const s = client();
  g.__schema ??= s`
    CREATE TABLE IF NOT EXISTS vaults (
      id TEXT PRIMARY KEY,          -- vault contract id (C...)
      sender TEXT NOT NULL,         -- sender G address
      recipient_key TEXT NOT NULL,  -- recipient ed25519 public key, hex
      created_at BIGINT NOT NULL
    )`.then(() => s`
    CREATE TABLE IF NOT EXISTS requests (
      id SERIAL PRIMARY KEY, vault TEXT NOT NULL, payee TEXT NOT NULL,
      amount TEXT NOT NULL, note TEXT,
      status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | declined | used
      created_at BIGINT NOT NULL
    )`).then(() => s`CREATE INDEX IF NOT EXISTS requests_vault ON requests (vault, status)`);
  await g.__schema;
  return s;
}

export type RequestStatus = "pending" | "approved" | "declined" | "used";
export interface Vault { id: string; sender: string; recipient_key: string; created_at: number }
export interface PayRequest {
  id: number; vault: string; payee: string; amount: string;
  note: string | null; status: RequestStatus; created_at: number;
}

// amount is a stroop-denominated integer kept as TEXT: i128 does not fit a JS number.
export async function addVault(id: string, sender: string, recipientKey: string) {
  const s = await sql();
  const [row] = await s<Vault[]>`
    INSERT INTO vaults (id, sender, recipient_key, created_at)
    VALUES (${id}, ${sender}, ${recipientKey}, ${Date.now()})
    ON CONFLICT (id) DO NOTHING RETURNING *`;
  return row; // undefined if it already existed
}

export async function getVault(id: string) {
  const s = await sql();
  return (await s<Vault[]>`SELECT * FROM vaults WHERE id = ${id}`)[0];
}

export async function addRequest(vault: string, payee: string, amount: string, note: string | null) {
  const s = await sql();
  const [row] = await s<PayRequest[]>`
    INSERT INTO requests (vault, payee, amount, note, created_at)
    VALUES (${vault}, ${payee}, ${amount}, ${note}, ${Date.now()}) RETURNING *`;
  return row;
}

export async function getRequest(id: number) {
  const s = await sql();
  return (await s<PayRequest[]>`SELECT * FROM requests WHERE id = ${id}`)[0];
}

export async function listRequests(vault: string, status?: RequestStatus) {
  const s = await sql();
  return s<PayRequest[]>`
    SELECT * FROM requests WHERE vault = ${vault}
    ${status ? s`AND status = ${status}` : s``} ORDER BY id DESC`;
}

// Moves a request out of `from` only; returns the updated row, or undefined if it was not in that state.
export async function transitionRequest(id: number, from: RequestStatus, to: RequestStatus) {
  const s = await sql();
  return (await s<PayRequest[]>`
    UPDATE requests SET status = ${to} WHERE id = ${id} AND status = ${from} RETURNING *`)[0];
}
