import { TransactionBuilder, rpc } from "@stellar/stellar-sdk";
import { HttpError } from "./http";

// Proves the vault's sender approved this exact payment on-chain, so the API doesn't have to take
// anyone's word for it. A transaction only passes if it:
//   - succeeded on the ledger, and is not a fee-bump wrapper
//   - was sent by the vault's registered sender (so the vault's require_auth accepted it)
//   - has exactly one operation: vault.approve_once(payee, amount) with these exact values
export async function verifyApproval(
  hash: string,
  want: { vault: string; payee: string; amount: string; sender: string },
): Promise<void> {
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
  if (res.status === rpc.Api.GetTransactionStatus.NOT_FOUND) throw new HttpError(400, "approval transaction not found");
  if (res.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new HttpError(400, "approval transaction did not succeed");

  const tx = TransactionBuilder.fromXDR(res.envelopeXdr, passphrase);
  if ("innerTransaction" in tx) throw new HttpError(400, "fee-bump approvals are not accepted");
  if (tx.source !== want.sender) throw new HttpError(400, "approval was not sent by this vault's sender");

  const op = tx.operations[0];
  if (tx.operations.length !== 1 || op.type !== "invokeHostFunction" || (op.source && op.source !== want.sender))
    throw new HttpError(400, "transaction is not a single approve_once call");

  // SDK 17 XDR objects expose their plain shape through toJSON, so round-trip them.
  const call = JSON.parse(JSON.stringify(op.func, (_k, x) => (typeof x === "bigint" ? x.toString() : x)))?.invoke_contract;
  const [payee, amount] = call?.args ?? [];
  if (
    call?.contract_address !== want.vault ||
    call?.function_name !== "approve_once" ||
    payee?.address !== want.payee ||
    amount?.i128 !== want.amount
  )
    throw new HttpError(400, "transaction does not approve this payment");
}
