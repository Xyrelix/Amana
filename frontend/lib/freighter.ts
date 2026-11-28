import { getNetwork, isConnected, requestAccess } from "@stellar/freighter-api";

// Connects the sender's Freighter wallet and checks it is on Testnet. Returns the G address.
export async function connect(): Promise<string> {
  if (!(await isConnected()).isConnected) throw new Error("Install the Freighter wallet first");
  const access = await requestAccess();
  if (access.error) throw new Error(access.error.message ?? "Freighter access was denied");
  const net = await getNetwork();
  if (net.network !== "TESTNET") throw new Error("Switch Freighter to Testnet");
  return access.address;
}
