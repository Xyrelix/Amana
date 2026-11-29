import { Address, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { addEvents, getCursor, setCursor, type VaultEvent } from "./db";

// One catch-up pass for one vault: reads the settlement token's events that touch the vault since
// the saved cursor, stores them, and moves the cursor. Run on demand (when a history list loads),
// so it suits serverless: no polling loop. Inserts are idempotent, so overlapping passes are safe.
//
// RPC facts this relies on (checked against testnet):
// - A Stellar Asset Contract transfer has topics ["transfer", from, to, "CODE:ISSUER"] and the
//   amount as its value; a mint has ["mint", to, "CODE:ISSUER"].
// - getEvents scans a slice of ledgers per call and can return an empty page with a new cursor,
//   so it pages until the cursor stops moving.
// - RPC keeps about a week of events, and that window slides while we page, hence the margin.

const PAGE = 100;
const MAX_PAGES = 30; // a full retention window is about 13 slices
const WINDOW_MARGIN = 50; // ledgers kept clear of the moving oldest edge
const FIRST_PASS_SLACK = 17_280; // about a day of ledgers before the vault was registered
const SECONDS_PER_LEDGER = 5;

export async function indexVault(vault: string, registeredAtMs: number): Promise<void> {
  const url = process.env.RPC_URL;
  const token = process.env.TOKEN_ID;
  if (!url || !token) throw new Error("RPC_URL and TOKEN_ID must be set");
  const server = new rpc.Server(url);

  const health = await server.getHealth();
  let start = await getCursor(vault);
  if (start == null) {
    // First pass: start a little before the vault was registered. Measured against the network's
    // own clock, since this machine's clock may disagree with it.
    // (RPC returns latestLedgerCloseTime, but the SDK's type leaves it out.)
    const closeTime = Number((health as { latestLedgerCloseTime?: string }).latestLedgerCloseTime) || Date.now() / 1000;
    const ageSeconds = closeTime - registeredAtMs / 1000;
    start = health.latestLedger - Math.ceil(Math.max(0, ageSeconds) / SECONDS_PER_LEDGER) - FIRST_PASS_SLACK;
  }
  start = Math.max(start, health.oldestLedger + WINDOW_MARGIN);
  if (start > health.latestLedger) return;

  const sym = (s: string) => xdr.ScVal.scvSymbol(s).toXDR("base64");
  const v = Address.fromString(vault).toScVal().toXDR("base64");
  const filters: rpc.Api.EventFilter[] = [
    { type: "contract", contractIds: [token], topics: [[sym("transfer"), v, "*", "*"]] },
    { type: "contract", contractIds: [token], topics: [[sym("transfer"), "*", v, "*"]] },
    { type: "contract", contractIds: [token], topics: [[sym("mint"), v, "*"]] },
  ];

  const found: VaultEvent[] = [];
  let cursor: string | undefined;
  let latest = health.latestLedger;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await server.getEvents(
      cursor ? { cursor, filters, limit: PAGE } : { startLedger: start, filters, limit: PAGE },
    );
    latest = res.latestLedger;
    for (const ev of res.events) {
      const event = toVaultEvent(vault, ev);
      if (event) found.push(event);
    }
    if (!res.cursor || res.cursor === cursor) break; // the cursor stopped moving: we're at the end
    cursor = res.cursor;
  }

  await addEvents(found);
  await setCursor(vault, latest);
}

function toVaultEvent(vault: string, ev: rpc.Api.EventResponse): VaultEvent | null {
  const topics = ev.topic.map((t) => scValToNative(t) as unknown);
  const raw = scValToNative(ev.value) as unknown;
  // Newer protocols may wrap the amount in a map ({ amount, to_muxed_id }).
  const amount = typeof raw === "bigint" ? raw : (raw as { amount?: bigint })?.amount;
  if (typeof amount !== "bigint") return null;

  const base = {
    id: ev.id, vault, ledger: ev.ledger, at: Date.parse(ev.ledgerClosedAt),
    amount: amount.toString(), tx_hash: ev.txHash,
  };
  const [name, a, b] = topics;
  if (name === "mint" && a === vault) return { ...base, kind: "in", counterparty: "mint" };
  if (name === "transfer" && a === vault) return { ...base, kind: "out", counterparty: String(b) };
  if (name === "transfer" && b === vault) return { ...base, kind: "in", counterparty: String(a) };
  return null;
}
