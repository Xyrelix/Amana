import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const path = process.env.DATABASE_URL ?? "./data/amana.db";
if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });

export const db = new DatabaseSync(path);
db.exec(`
  CREATE TABLE IF NOT EXISTS vaults (
    id TEXT PRIMARY KEY,           -- vault contract id (C...)
    sender TEXT NOT NULL,          -- sender G address
    recipient_key TEXT NOT NULL,   -- recipient ed25519 public key, hex
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS requests (
    id INTEGER PRIMARY KEY, vault TEXT NOT NULL, payee TEXT NOT NULL,
    amount TEXT NOT NULL, note TEXT,
    status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | declined | used
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS requests_vault ON requests (vault, status);
`);

export type RequestStatus = "pending" | "approved" | "declined" | "used";
export interface Vault { id: string; sender: string; recipient_key: string; created_at: number }
export interface PayRequest {
  id: number; vault: string; payee: string; amount: string;
  note: string | null; status: RequestStatus; created_at: number;
}

// amount is a stroop-denominated integer kept as TEXT: i128 does not fit a JS number.
export const addVault = (id: string, sender: string, recipientKey: string) =>
  db.prepare("INSERT INTO vaults (id, sender, recipient_key, created_at) VALUES (?, ?, ?, ?)")
    .run(id, sender, recipientKey, Date.now());

export const getVault = (id: string) =>
  db.prepare("SELECT * FROM vaults WHERE id = ?").get(id) as unknown as Vault | undefined;

export const addRequest = (vault: string, payee: string, amount: string, note: string | null) =>
  Number(
    db.prepare("INSERT INTO requests (vault, payee, amount, note, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(vault, payee, amount, note, Date.now()).lastInsertRowid,
  );

export const getRequest = (id: number) =>
  db.prepare("SELECT * FROM requests WHERE id = ?").get(id) as unknown as PayRequest | undefined;

export const listRequests = (vault: string, status?: RequestStatus) =>
  (status
    ? db.prepare("SELECT * FROM requests WHERE vault = ? AND status = ? ORDER BY id DESC").all(vault, status)
    : db.prepare("SELECT * FROM requests WHERE vault = ? ORDER BY id DESC").all(vault)
  ) as unknown as PayRequest[];

// Moves a request out of `from` only; returns false if it was not in that state.
export const transitionRequest = (id: number, from: RequestStatus, to: RequestStatus) =>
  db.prepare("UPDATE requests SET status = ? WHERE id = ? AND status = ?").run(to, id, from).changes > 0;
