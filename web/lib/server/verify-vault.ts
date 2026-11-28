import { createHash } from "node:crypto";
import { rpc } from "@stellar/stellar-sdk";
import { HttpError } from "./http";
import { fetchSenderCall } from "./verify-approval";

// Proves a vault registration against the ledger, so nobody can register a vault with a sender or
// recipient key it doesn't really have (or squat someone else's vault id):
//   - the sender's own transaction called init(sender, recipientKey, token) on this vault
//   - the vault's deployed code is exactly the Amana vault wasm this deployment uses
export async function verifyVaultInit(
  hash: string,
  want: { vault: string; sender: string; recipientKey: string },
): Promise<void> {
  const token = process.env.TOKEN_ID;
  const wasmHash = process.env.VAULT_WASM_HASH;
  const url = process.env.RPC_URL;
  if (!token || !wasmHash || !url) throw new Error("TOKEN_ID, VAULT_WASM_HASH and RPC_URL must be set");

  const call = await fetchSenderCall(hash, want.sender);
  const [sender, key, tok] = call.args;
  if (
    call.contract !== want.vault ||
    call.fn !== "init" ||
    sender?.address !== want.sender ||
    key?.bytes?.toLowerCase() !== want.recipientKey ||
    tok?.address !== token
  )
    throw new HttpError(400, "transaction does not initialize this vault");

  const wasm = await new rpc.Server(url).getContractWasmByContractId(want.vault);
  if (createHash("sha256").update(wasm).digest("hex") !== wasmHash.toLowerCase())
    throw new HttpError(400, "this contract is not the Amana vault");
}
