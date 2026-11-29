import { getAddress, getNetwork, isConnected, requestAccess, signMessage, signTransaction } from "@stellar/freighter-api";

// Asks the wallet to sign a text message (SEP-53); returns the 64-byte signature as base64.
export async function signText(message: string, address: string): Promise<string> {
  const res = await signMessage(message, { address, networkPassphrase: process.env.NEXT_PUBLIC_NETWORK_PASSPHRASE });
  if (res.error || !res.signedMessage) throw new Error(res.error?.message ?? "Freighter did not sign the message");
  const sig: unknown = res.signedMessage;
  // Typed as a Buffer, but across the extension boundary it may arrive as base64 text or plain bytes.
  if (typeof sig === "string") return sig;
  const bytes = sig instanceof Uint8Array ? sig : Uint8Array.from((sig as { data?: number[] }).data ?? []);
  return btoa(String.fromCharCode(...bytes));
}

// The wallet's address if this site was already allowed (no popup), otherwise null.
export async function currentAddress(): Promise<string | null> {
  try {
    const res = await getAddress();
    return res.error || !res.address ? null : res.address;
  } catch {
    return null;
  }
}

// Asks the wallet to sign a transaction; the user confirms in the Freighter popup.
export async function signXdr(txXdr: string, address: string): Promise<string> {
  const res = await signTransaction(txXdr, {
    networkPassphrase: process.env.NEXT_PUBLIC_NETWORK_PASSPHRASE,
    address,
  });
  if (res.error) throw new Error(res.error.message ?? "Freighter did not sign the transaction");
  return res.signedTxXdr;
}

// Connects the sender's Freighter wallet and checks it is on Testnet. Returns the G address.
export async function connect(): Promise<string> {
  if (!(await isConnected()).isConnected) throw new Error("Install the Freighter wallet first");
  const access = await requestAccess();
  if (access.error) throw new Error(access.error.message ?? "Freighter access was denied");
  const net = await getNetwork();
  if (net.network !== "TESTNET") throw new Error("Switch Freighter to Testnet");
  return access.address;
}
