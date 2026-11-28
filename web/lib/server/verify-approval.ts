import { TransactionBuilder, rpc } from "@stellar/stellar-sdk";
import { HttpError } from "./http";

export interface ChainCall { contract: string; fn: string; args: Record<string, string>[] }

// Fetches a transaction from the ledger and returns its single contract call, but only if it
//   - succeeded, and is not a fee-bump wrapper
//   - was sent by `sender`
//   - has exactly one operation, an invoke-contract call
// Everything the caller then checks (contract, function, arguments) comes from the ledger,
// never from the client.
export async function fetchSenderCall(hash: string, sender: string): Promise<ChainCall> {
  const url = process.env.RPC_URL;
  const passphrase = process.env.NETWORK_PASSPHRASE;
  if (!url || !passphrase) throw new Error("RPC_URL and NETWORK_PASSPHRASE must be set");
  const server = new rpc.Server(url);

  // The client waits for confirmation first, but RPC can lag a moment behind.
  let res = await server.getTransaction(hash);
  for (let i = 0; i < 8 && res.status === rpc.Api.GetTransactionStatus.NOT_FOUND; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    res = await server.getTransaction(hash);
  }
  if (res.status === rpc.Api.GetTransactionStatus.NOT_FOUND) throw new HttpError(400, "transaction not found");
  if (res.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new HttpError(400, "transaction did not succeed");

  const tx = TransactionBuilder.fromXDR(res.envelopeXdr, passphrase);
  if ("innerTransaction" in tx) throw new HttpError(400, "fee-bump transactions are not accepted");
  if (tx.source !== sender) throw new HttpError(400, "transaction was not sent by this vault's sender");

  const op = tx.operations[0];
  if (tx.operations.length !== 1 || op.type !== "invokeHostFunction" || (op.source && op.source !== sender))
    throw new HttpError(400, "transaction is not a single contract call");

  // SDK 17 XDR objects expose their plain shape through toJSON, so round-trip them.
  const call = JSON.parse(JSON.stringify(op.func, (_k, x) => (typeof x === "bigint" ? x.toString() : x)))?.invoke_contract;
  if (!call?.contract_address || !call?.function_name) throw new HttpError(400, "transaction is not a contract call");
  return { contract: call.contract_address, fn: call.function_name, args: call.args ?? [] };
}

// Proves the vault's sender approved this exact payment on-chain: one approve_once(payee, amount).
export async function verifyApproval(
  hash: string,
  want: { vault: string; payee: string; amount: string; sender: string },
): Promise<void> {
  const call = await fetchSenderCall(hash, want.sender);
  const [payee, amount] = call.args;
  if (
    call.contract !== want.vault ||
    call.fn !== "approve_once" ||
    payee?.address !== want.payee ||
    amount?.i128 !== want.amount
  )
    throw new HttpError(400, "transaction does not approve this payment");
}
