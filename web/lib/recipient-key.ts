import type { Keypair } from "@stellar/stellar-sdk";
import { prepareAccount, prepareTransfer, submitAccount, submitTransfer, type TransferInput } from "./api";

// The recipient's ed25519 signing key lives in this browser. It never goes to the server: the
// relayer only ever receives signatures over a prepared payload.
// ponytail: stored in localStorage, so page scripts can read it. Replace with a passkey
// (secp256r1) before real funds, as IMPLEMENTATION.md and INTEGRATION.md section 13 note.
const STORAGE_KEY = "amana.recipient.secret";

// Loaded on demand so the Stellar SDK stays out of the first page load. One retry: a code-split
// chunk can fail to load once (dev recompiles, flaky network) and then succeed.
async function sdk() {
  try {
    return await import("@stellar/stellar-sdk");
  } catch {
    await new Promise((r) => setTimeout(r, 400));
    return import("@stellar/stellar-sdk");
  }
}

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));

export async function loadKey(): Promise<Keypair | null> {
  const secret = localStorage.getItem(STORAGE_KEY);
  if (!secret) return null;
  return (await sdk()).Keypair.fromSecret(secret);
}

export async function createKey(): Promise<Keypair> {
  const kp = (await sdk()).Keypair.random();
  localStorage.setItem(STORAGE_KEY, kp.secret());
  return kp;
}

export async function importKey(secret: string): Promise<Keypair> {
  let kp: Keypair;
  try {
    kp = (await sdk()).Keypair.fromSecret(secret.trim());
  } catch {
    throw new Error("That isn't a valid secret key. It should start with S.");
  }
  localStorage.setItem(STORAGE_KEY, kp.secret());
  return kp;
}

export const removeKey = () => localStorage.removeItem(STORAGE_KEY);

// The 32-byte public key as hex: what the vault stores as `recipient_key`.
export const publicKeyHex = (kp: Keypair) => toHex(kp.rawPublicKey());

// prepare -> sign the payload with the recipient's key -> submit. The server rebuilds the
// transaction itself and pays the fee. Throws ApiError with the vault's `code` if it refuses.
export async function pay(kp: Keypair, t: TransferInput, requestId?: number): Promise<{ hash: string }> {
  const p = await prepareTransfer(t);
  const signatureHex = toHex(kp.sign(fromHex(p.payloadHex) as never));
  return submitTransfer({ ...t, nonce: p.nonce, validUntilLedger: p.validUntilLedger, signatureHex, requestId });
}

// Sets up the recipient's own account with no XLM: the server builds a sponsored transaction,
// this key signs its hash, and the server rebuilds the same transaction and submits it.
export async function setUpAccount(kp: Keypair, vault: string): Promise<void> {
  const p = await prepareAccount(vault);
  if (p.ready) return;
  if (p.account !== kp.publicKey()) throw new Error("This key doesn't match the vault's recipient.");
  const { create, trust, sequence, maxTime } = p;
  await submitAccount(vault, { create, trust, sequence, maxTime, signatureHex: toHex(kp.sign(fromHex(p.txHashHex) as never)) });
}
