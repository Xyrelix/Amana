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
    )`).then(() => s`CREATE INDEX IF NOT EXISTS requests_vault ON requests (vault, status)`)
    // Hash of the sender's on-chain approve_once transaction. Unique, so one approval can't back two requests.
    .then(() => s`ALTER TABLE requests ADD COLUMN IF NOT EXISTS approval_tx TEXT`)
    .then(() => s`CREATE UNIQUE INDEX IF NOT EXISTS requests_approval_tx ON requests (approval_tx)`)
    .then(() => s`CREATE INDEX IF NOT EXISTS vaults_sender ON vaults (sender)`)
    // Which payees to look up on-chain for a vault. The rules themselves live on-chain.
    .then(() => s`CREATE TABLE IF NOT EXISTS vault_payees (
      vault TEXT NOT NULL, payee TEXT NOT NULL, PRIMARY KEY (vault, payee))`)
    // Token movements in and out of each vault, copied from the chain by the indexer. RPC keeps
    // events for about a week; this table keeps them for good. The event id makes inserts idempotent.
    .then(() => s`CREATE TABLE IF NOT EXISTS vault_events (
      id TEXT PRIMARY KEY, vault TEXT NOT NULL, ledger INTEGER NOT NULL, at BIGINT NOT NULL,
      kind TEXT NOT NULL,          -- in | out
      counterparty TEXT NOT NULL,  -- the other address, or 'mint'
      amount TEXT NOT NULL, tx_hash TEXT NOT NULL)`)
    .then(() => s`CREATE INDEX IF NOT EXISTS vault_events_vault ON vault_events (vault, ledger DESC)`)
    // The ledger the next indexing pass for a vault starts from.
    .then(() => s`CREATE TABLE IF NOT EXISTS vault_cursors (vault TEXT PRIMARY KEY, next_ledger INTEGER NOT NULL)`)
    // One row per relayed payment attempt, with the fee the relayer agreed to pay (0 until known).
    .then(() => s`CREATE TABLE IF NOT EXISTS relay_log (
      id SERIAL PRIMARY KEY, vault TEXT NOT NULL, at BIGINT NOT NULL, fee BIGINT NOT NULL DEFAULT 0)`)
    .then(() => s`CREATE INDEX IF NOT EXISTS relay_log_vault ON relay_log (vault, at)`)
    // A failed setup (database down at cold start) is retried on the next query, not cached forever.
    .catch((e) => { g.__schema = undefined; throw e; });
  await g.__schema;
  return s;
}

export type RequestStatus = "pending" | "approved" | "declined" | "used";
export interface Vault { id: string; sender: string; recipient_key: string; created_at: number }
export interface PayRequest {
  id: number; vault: string; payee: string; amount: string;
  note: string | null; status: RequestStatus; created_at: number; approval_tx: string | null;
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

export async function listVaultsBySender(sender: string) {
  const s = await sql();
  return s<Vault[]>`SELECT * FROM vaults WHERE sender = ${sender} ORDER BY created_at DESC`;
}

export async function addPayee(vault: string, payee: string) {
  const s = await sql();
  await s`INSERT INTO vault_payees (vault, payee) VALUES (${vault}, ${payee}) ON CONFLICT DO NOTHING`;
}

export async function listPayees(vault: string) {
  const s = await sql();
  return (await s<{ payee: string }[]>`SELECT payee FROM vault_payees WHERE vault = ${vault} ORDER BY payee`).map((r) => r.payee);
}

export interface VaultEvent {
  id: string; vault: string; ledger: number; at: number;
  kind: "in" | "out"; counterparty: string; amount: string; tx_hash: string;
}

export async function addEvents(events: VaultEvent[]) {
  if (!events.length) return;
  const s = await sql();
  await s`INSERT INTO vault_events ${s(events as unknown as Record<string, unknown>[], "id", "vault", "ledger", "at", "kind", "counterparty", "amount", "tx_hash")}
          ON CONFLICT (id) DO NOTHING`;
}

export async function listEvents(vault: string, limit = 50) {
  const s = await sql();
  return s<VaultEvent[]>`SELECT * FROM vault_events WHERE vault = ${vault} ORDER BY ledger DESC, id DESC LIMIT ${limit}`;
}

export async function getCursor(vault: string) {
  const s = await sql();
  return (await s<{ next_ledger: number }[]>`SELECT next_ledger FROM vault_cursors WHERE vault = ${vault}`)[0]?.next_ledger;
}

// Only ever moves forward, so two overlapping passes can't rewind it.
export async function setCursor(vault: string, nextLedger: number) {
  const s = await sql();
  await s`INSERT INTO vault_cursors (vault, next_ledger) VALUES (${vault}, ${nextLedger})
          ON CONFLICT (vault) DO UPDATE SET next_ledger = GREATEST(vault_cursors.next_ledger, EXCLUDED.next_ledger)`;
}

// Relay usage for a vault: attempts since `attemptsSince`, and fees committed since `feesSince`.
export async function relayUsage(vault: string, attemptsSince: number, feesSince: number) {
  const s = await sql();
  const [row] = await s<{ attempts: number; fees: string }[]>`
    SELECT COUNT(*) FILTER (WHERE at >= ${attemptsSince})::int AS attempts,
           COALESCE(SUM(fee) FILTER (WHERE at >= ${feesSince}), 0)::text AS fees
    FROM relay_log WHERE vault = ${vault}`;
  return { attempts: row.attempts, fees: BigInt(row.fees) };
}

export async function logRelayAttempt(vault: string, at: number) {
  const s = await sql();
  return (await s<{ id: number }[]>`INSERT INTO relay_log (vault, at) VALUES (${vault}, ${at}) RETURNING id`)[0].id;
}

export async function setRelayFee(id: number, fee: bigint) {
  const s = await sql();
  await s`UPDATE relay_log SET fee = ${fee.toString()} WHERE id = ${id}`;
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
// `approvalTx` records the on-chain approval; a duplicate hash throws a Postgres 23505 error.
export async function transitionRequest(id: number, from: RequestStatus, to: RequestStatus, approvalTx?: string) {
  const s = await sql();
  return (await s<PayRequest[]>`
    UPDATE requests SET status = ${to}, approval_tx = COALESCE(${approvalTx ?? null}, approval_tx)
    WHERE id = ${id} AND status = ${from} RETURNING *`)[0];
}

// For /api/health: connects and ensures the schema, so a missing or unreachable database shows up.
export async function ping() {
  const s = await sql();
  await s`SELECT 1`;
}
