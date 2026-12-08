const API = "/api";

export type RequestStatus = "pending" | "approved" | "declined" | "used";

export interface PayRequest {
  id: number;
  vault: string;
  payee: string;
  amount: string; // stroops, as a string (i128 does not fit a JS number)
  note: string | null;
  status: RequestStatus;
  created_at: number;
}

export interface Withdrawal {
  id: string;
  status: "pending" | "completed";
  simulated: boolean;
  fiatCurrency: string;
  fiatAmount: string;
}

// `code` is the vault's stable rejection reason when a payment is refused (NotAllowed, OverCap, BadSignature).
export class ApiError extends Error {
  constructor(message: string, public code?: string) { super(message); }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json" },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(body.error ?? `Request failed (${res.status})`, body.code);
  return body as T;
}

const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

export const getRequest = (id: number) => call<PayRequest>(`/requests/${id}`);

export const listRequests = (vault: string, status?: RequestStatus) =>
  call<PayRequest[]>(`/requests?vault=${vault}${status ? `&status=${status}` : ""}`);

export const createRequest = (b: { vault: string; payee: string; amount: string; note?: string }) =>
  call<PayRequest>("/requests", post(b));

// Approving needs the hash of the sender's on-chain approve_once transaction; the server checks it.
export const approveRequest = (id: number, txHash: string) =>
  call<PayRequest>(`/requests/${id}`, { method: "PATCH", body: JSON.stringify({ status: "approved", txHash }) });

// What the sender's wallet signs (SEP-53) to decline. It names the request and the vault, so a
// signature can only ever decline that one request. The server rebuilds the same text to verify.
export const declineMessage = (id: number, vault: string) => `Amana: decline request ${id} in vault ${vault}`;

// `signature` is the sender's SEP-53 signature over declineMessage, base64.
export const declineRequest = (id: number, signature: string) =>
  call<PayRequest>(`/requests/${id}`, { method: "PATCH", body: JSON.stringify({ status: "declined", signature }) });

export const cashOut = (b: { account: string; asset: string; amount: string }) =>
  call<Withdrawal>("/cashout", post(b));

export interface Vault { id: string; sender: string; recipient_key: string; created_at: number }
export const getVault = (id: string) => call<Vault>(`/vaults/${id}`);
export const listVaults = (sender: string) => call<Vault[]>(`/vaults?sender=${sender}`);

// `initTx` is the hash of the sender's own init transaction; the server verifies it on the ledger.
export const registerVault = (b: { id: string; sender: string; recipientKey: string; initTx: string }) =>
  call<Vault>("/vaults", post(b));

export interface RuleState { payee: string; category: string; cap: string; period: number; spent: string }
export interface VaultState { balance: string; rules: RuleState[] }
export const getVaultState = (id: string) => call<VaultState>(`/vaults/${id}/state`);
export const addPayee = (id: string, payee: string) => call<{ ok: boolean }>(`/vaults/${id}/payees`, post({ payee }));

export interface VaultEvent {
  id: string; ledger: number; at: number; kind: "in" | "out";
  counterparty: string; amount: string; tx_hash: string;
}
// `stale` is true when the chain couldn't be reached and the list may be missing the newest movements.
export const getHistory = (id: string) => call<{ events: VaultEvent[]; stale: boolean }>(`/vaults/${id}/history`);

export interface TransferInput { vault: string; payee: string; amount: string }
export interface Prepared { nonce: string; validUntilLedger: number; payloadHex: string }

export const prepareTransfer = (t: TransferInput) => call<Prepared>("/relay/prepare", post(t));

export const submitTransfer = (t: TransferInput & Omit<Prepared, "payloadHex"> & { signatureHex: string; requestId?: number }) =>
  call<{ hash: string }>("/relay/transfer", post(t));

// Amounts: 7 decimals on chain. "12.5" <-> "125000000".
export function toStroops(input: string): string {
  const s = input.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(s)) throw new Error("Enter an amount like 25 or 25.50");
  const [whole, frac = ""] = s.split(".");
  const out = BigInt(whole + frac.padEnd(7, "0")).toString();
  if (out === "0") throw new Error("Amount must be more than zero");
  return out;
}

export function fromStroops(stroops: string): string {
  const s = BigInt(stroops).toString().padStart(8, "0");
  const frac = s.slice(-7).replace(/0+$/, "");
  const whole = Number(s.slice(0, -7)).toLocaleString("en-US");
  return frac ? `${whole}.${frac}` : whole;
}

export const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

// The recipient's own Stellar account (allowance and cash-out). The relayer sets it up and pays
// its reserves; the recipient signs once.
export interface AccountStatus { account: string; ready: boolean; balance: string | null }
export interface AccountPrepared { ready: false; account: string; create: boolean; trust: boolean; sequence: string; maxTime: number; txHashHex: string }
export const getAccountStatus = (vault: string) => call<AccountStatus>(`/vaults/${vault}/account`);
export const prepareAccount = (vault: string) => call<AccountPrepared | { ready: true; account: string }>(`/vaults/${vault}/account`, post({}));
export const submitAccount = (vault: string, b: Omit<AccountPrepared, "ready" | "account" | "txHashHex"> & { signatureHex: string }) =>
  call<{ hash: string }>(`/vaults/${vault}/account`, post(b));
