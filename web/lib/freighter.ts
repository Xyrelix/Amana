import { getAddress, getNetwork, isConnected, requestAccess, signTransaction } from "@stellar/freighter-api";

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
