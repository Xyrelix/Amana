import { Address, BASE_FEE, Operation, TransactionBuilder, nativeToScVal, rpc } from "@stellar/stellar-sdk";

// The sender's approval, on-chain: vault.approve_once(payee, amount), signed by the sender's wallet.
// The sender's own account is the transaction source, so it pays the fee and also satisfies the
// vault's `sender.require_auth()`. `sign` is injected: Freighter in the browser (lib/freighter.ts),
// a plain keypair in scripts/approve-test.mjs.
//
// Returns the transaction hash once the ledger has confirmed it. The API then verifies that hash
// against the ledger before it marks the request approved.
// ponytail: approve_once keeps one slot per payee, so a second approval for the same payee
// overwrites the first until the first payment uses it up.
export async function approveOnChain(args: {
  vault: string;
  payee: string;
  amount: string;
  source: string; // the sender's G address
  sign: (txXdr: string) => Promise<string>; // returns the signed XDR
}): Promise<string> {
  const url = process.env.NEXT_PUBLIC_RPC_URL;
  const passphrase = process.env.NEXT_PUBLIC_NETWORK_PASSPHRASE;
  if (!url || !passphrase) throw new Error("NEXT_PUBLIC_RPC_URL and NEXT_PUBLIC_NETWORK_PASSPHRASE must be set");
  const server = new rpc.Server(url);

  const account = await server.getAccount(args.source);
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: passphrase })
    .addOperation(
      Operation.invokeContractFunction({
        contract: args.vault,
        function: "approve_once",
        args: [
          Address.fromString(args.payee).toScVal(),
          nativeToScVal(BigInt(args.amount), { type: "i128" }),
        ],
      }),
    )
    // No time bounds: the sequence number protects against replay, and a skewed local clock would
    // otherwise make the network reject the transaction as too late.
    .setTimeout(0)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error("The vault rejected the approval: " + sim.error);

  const signed = TransactionBuilder.fromXDR(await args.sign(rpc.assembleTransaction(tx, sim).build().toXDR()), passphrase);
  const sent = await server.sendTransaction(signed);
  if (sent.status === "ERROR") throw new Error("The network rejected the approval.");

  const done = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error("The approval did not confirm on-chain.");
  return sent.hash;
}
