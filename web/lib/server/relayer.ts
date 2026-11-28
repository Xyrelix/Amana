import { randomBytes } from "node:crypto";
import {
  Address, BASE_FEE, Keypair, Operation, TransactionBuilder, hash, nativeToScVal, rpc, xdr,
} from "@stellar/stellar-sdk";

// Relays one recipient payment: token.transfer(vault, payee, amount).
// The recipient signs only the authorization payload (an ed25519 signature that the vault's
// __check_auth verifies). The relayer account is the transaction source and pays the fee.
//
// Two steps, both stateless:
//   prepareTransfer -> { nonce, validUntilLedger, payloadHex }   (recipient signs payloadHex)
//   submitTransfer  -> rebuilds the transaction from the same fields plus the signature.
// The relayer never accepts transaction XDR from the client, so a caller cannot add operations
// to a transaction the relayer pays for.

export interface TransferInput { vault: string; payee: string; amount: string }
export interface Prepared { nonce: string; validUntilLedger: number; payloadHex: string }
export interface Signed extends TransferInput {
  nonce: string; validUntilLedger: number; signatureHex: string;
}

// Thrown when simulation rejects the payment, e.g. the vault's __check_auth refused it.
export class PolicyError extends Error {}

const LEDGER_WINDOW = 120; // ~10 minutes at 5s per ledger

function env() {
  const need = (k: string) => {
    const v = process.env[k];
    if (!v) throw new Error(`${k} is not set`);
    return v;
  };
  return {
    server: new rpc.Server(need("RPC_URL")),
    passphrase: need("NETWORK_PASSPHRASE"),
    token: need("TOKEN_ID"),
    relayer: Keypair.fromSecret(need("RELAYER_SECRET")),
  };
}

const scAddr = (a: string) => Address.fromString(a).toScAddress();
const scAmount = (amount: string) => nativeToScVal(BigInt(amount), { type: "i128" });

function invocation(token: string, { vault, payee, amount }: TransferInput) {
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: scAddr(token),
        functionName: "transfer",
        args: [xdr.ScVal.scvAddress(scAddr(vault)), xdr.ScVal.scvAddress(scAddr(payee)), scAmount(amount)],
      }),
    ),
    subInvocations: [],
  });
}

// The 32 bytes the vault receives as signature_payload in __check_auth.
function payload(passphrase: string, inv: xdr.SorobanAuthorizedInvocation, nonce: string, validUntil: number) {
  const preimage = xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(
    new xdr.HashIdPreimageSorobanAuthorization({
      networkId: hash(Buffer.from(passphrase)),
      nonce: xdr.Int64.fromString(nonce),
      signatureExpirationLedger: validUntil,
      invocation: inv,
    }),
  );
  return hash(preimage.toXDR());
}

export async function prepareTransfer(t: TransferInput): Promise<Prepared> {
  const { server, passphrase, token } = env();
  const nonce = (BigInt("0x" + randomBytes(8).toString("hex")) & ((1n << 63n) - 1n)).toString();
  const validUntilLedger = (await server.getLatestLedger()).sequence + LEDGER_WINDOW;
  const payloadHex = Buffer.from(payload(passphrase, invocation(token, t), nonce, validUntilLedger)).toString("hex");
  return { nonce, validUntilLedger, payloadHex };
}

export async function submitTransfer(s: Signed): Promise<{ hash: string }> {
  const { server, passphrase, token, relayer } = env();
  const sig = Buffer.from(s.signatureHex, "hex");
  if (sig.length !== 64) throw new Error("signature must be 64 bytes");

  const inv = invocation(token, s);
  const entry = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: scAddr(s.vault),
        nonce: xdr.Int64.fromString(s.nonce),
        signatureExpirationLedger: s.validUntilLedger,
        signature: xdr.ScVal.scvBytes(sig), // matches the vault's `Signature = BytesN<64>`
      }),
    ),
    rootInvocation: inv,
  });

  const account = await server.getAccount(relayer.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: passphrase })
    .addOperation(
      Operation.invokeContractFunction({
        contract: token,
        function: "transfer",
        args: [xdr.ScVal.scvAddress(scAddr(s.vault)), xdr.ScVal.scvAddress(scAddr(s.payee)), scAmount(s.amount)],
        auth: [entry],
      }),
    )
    // No time bounds: validity is bounded by the auth entry's validUntilLedger, and a local
    // clock that drifts from the network's makes wall-clock bounds fail with tx_too_late.
    .setTimeout(0)
    .build();

  // Simulation runs the vault's __check_auth, so a policy rejection surfaces here, before any fee is spent.
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new PolicyError(sim.error);

  // ponytail: no per-recipient rate limit or sponsored-fee cap yet (IMPLEMENTATION.md section 7)
  const ready = rpc.assembleTransaction(tx, sim).build();
  ready.sign(relayer);
  const sent = await server.sendTransaction(ready);
  if (sent.status === "ERROR") throw new Error("relay failed: " + JSON.stringify(sent.errorResult));

  // ponytail: poll inline; fine for a few seconds on testnet, move to a status endpoint if slower
  const done = await server.pollTransaction(sent.hash, { attempts: 20 });
  if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`transaction ${done.status}`);
  return { hash: sent.hash };
}
