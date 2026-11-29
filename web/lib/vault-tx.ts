import {
  Address, Asset, BASE_FEE, Horizon, Operation, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr,
} from "@stellar/stellar-sdk";

// Every sender action on-chain, signed by the sender's wallet. The sender's own account is the
// transaction source: it pays the fee and satisfies the vault's `sender.require_auth()`.
// `sign` is injected: Freighter in the browser (lib/freighter.ts), a plain keypair in scripts/.
// One self-contained file so scripts can import it directly with Node's type stripping.

export type Sign = (txXdr: string) => Promise<string>; // takes unsigned XDR, returns signed XDR

const cfg = () => {
  const url = process.env.NEXT_PUBLIC_RPC_URL;
  const passphrase = process.env.NEXT_PUBLIC_NETWORK_PASSPHRASE;
  if (!url || !passphrase) throw new Error("NEXT_PUBLIC_RPC_URL and NEXT_PUBLIC_NETWORK_PASSPHRASE must be set");
  return { server: new rpc.Server(url), passphrase };
};

const addr = (a: string) => Address.fromString(a).toScVal();
const i128 = (n: string) => nativeToScVal(BigInt(n), { type: "i128" });
const hexToBytes = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));

async function run(
  source: string, op: xdr.Operation, sign: Sign,
): Promise<{ hash: string; returnValue: unknown }> {
  const { server, passphrase } = cfg();
  const tx = new TransactionBuilder(await server.getAccount(source), { fee: BASE_FEE, networkPassphrase: passphrase })
    .addOperation(op)
    // No time bounds: the sequence number protects against replay, and a skewed local clock would
    // otherwise make the network reject the transaction as too late.
    .setTimeout(0)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error("The network rejected this action: " + sim.error);

  const signed = TransactionBuilder.fromXDR(await sign(rpc.assembleTransaction(tx, sim).build().toXDR()), passphrase);
  const sent = await server.sendTransaction(signed);
  if (sent.status === "ERROR") throw new Error("The network rejected this action.");

  const done = await confirm(server, sent.hash);
  if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error("The action did not confirm on-chain.");
  return { hash: sent.hash, returnValue: done.returnValue ? scValToNative(done.returnValue) : undefined };
}

// Waits for the ledger's verdict, riding out brief RPC outages. A dropped poll must not make a
// transaction that landed look failed: the user would retry, and could fund a vault twice.
async function confirm(server: rpc.Server, hash: string) {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await server.getTransaction(hash);
      if (res.status !== rpc.Api.GetTransactionStatus.NOT_FOUND) return res;
    } catch {
      // network blip: keep polling
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`Couldn't confirm transaction ${hash} yet. Check it before retrying: it may still go through.`);
}

const call = (contract: string, fn: string, args: xdr.ScVal[]) =>
  Operation.invokeContractFunction({ contract, function: fn, args });

/** Deploys a new vault contract from the uploaded wasm. Returns its contract id and the tx hash. */
export async function deployVault(a: { source: string; wasmHash: string; sign: Sign }) {
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const op = Operation.createCustomContract({
    address: Address.fromString(a.source),
    wasmHash: hexToBytes(a.wasmHash) as never,
    salt: salt as never,
  });
  const { hash, returnValue } = await run(a.source, op, a.sign);
  return { vault: String(returnValue), hash };
}

/** One-time setup: who the sender is, the recipient's public key (hex), and the settlement token. */
export const initVault = (a: { source: string; vault: string; recipientKeyHex: string; token: string; sign: Sign }) =>
  run(a.source, call(a.vault, "init", [addr(a.source), xdr.ScVal.scvBytes(hexToBytes(a.recipientKeyHex) as never), addr(a.token)]), a.sign);

/** Adds or updates an allowed payee. `cap` in stroops per `period` seconds; `category` is a short label. */
export const setRule = (a: { source: string; vault: string; payee: string; category: string; cap: string; period: number; sign: Sign }) =>
  run(a.source, call(a.vault, "set_rule", [
    addr(a.payee), xdr.ScVal.scvSymbol(a.category), i128(a.cap), nativeToScVal(BigInt(a.period), { type: "u64" }),
  ]), a.sign);

export const removeRule = (a: { source: string; vault: string; payee: string; sign: Sign }) =>
  run(a.source, call(a.vault, "remove_rule", [addr(a.payee)]), a.sign);

/** Moves settlement tokens from the sender into the vault. */
export async function fundVault(a: { source: string; token: string; vault: string; amount: string; sign: Sign }) {
  try {
    return await run(a.source, call(a.token, "transfer", [addr(a.source), addr(a.vault), i128(a.amount)]), a.sign);
  } catch (e) {
    // The token contract's "insufficient balance" error, in words a person can act on.
    if (/Error\(Contract, #10\)/.test((e as Error).message)) throw new Error("You don't have enough MUSDC in your wallet for that amount.");
    throw e;
  }
}

// ---- Funding from another asset (Stellar path payments) ------------------------------------------
// A classic path payment and a Soroban call can't share a transaction, so this is two steps, two
// wallet signatures: convert into the settlement asset (paid to the sender's own account), then add
// exactly what arrived to the vault. Assets are "CODE:ISSUER" strings, amounts are stroops.

const toAsset = (s: string) => {
  const [code, issuer] = s.split(":");
  return new Asset(code, issuer);
};
const toDecimal = (stroops: bigint) => {
  const s = stroops.toString().padStart(8, "0");
  return `${s.slice(0, -7)}.${s.slice(-7)}`;
};
const toStroops = (decimal: string) => {
  const [whole, frac = ""] = decimal.split(".");
  return BigInt(whole + frac.padEnd(7, "0").slice(0, 7));
};
const horizon = () => {
  const url = process.env.NEXT_PUBLIC_HORIZON_URL;
  if (!url) throw new Error("NEXT_PUBLIC_HORIZON_URL must be set");
  return new Horizon.Server(url);
};

/** The best route and how much of `destAsset` `amount` of `sourceAsset` buys right now, in stroops. */
export async function quoteConversion(a: { sourceAsset: string; destAsset: string; amount: bigint }) {
  const { records } = await horizon().strictSendPaths(toAsset(a.sourceAsset), toDecimal(a.amount), [toAsset(a.destAsset)]).call();
  if (!records.length) throw new Error("No conversion route is available right now.");
  const best = records.reduce((x, y) => (toStroops(y.destination_amount) > toStroops(x.destination_amount) ? y : x));
  return {
    destAmount: toStroops(best.destination_amount),
    path: best.path.map((p) => (p.asset_type === "native" ? Asset.native() : new Asset(p.asset_code!, p.asset_issuer!))),
  };
}

async function balanceOf(account: string, asset: string) {
  const [code, issuer] = asset.split(":");
  const b = (await horizon().loadAccount(account)).balances.find(
    (x) => "asset_code" in x && x.asset_code === code && x.asset_issuer === issuer,
  );
  return b ? toStroops(b.balance) : 0n;
}

async function submitClassic(source: string, op: xdr.Operation, sign: Sign) {
  const { server, passphrase } = cfg();
  const tx = new TransactionBuilder(await server.getAccount(source), { fee: BASE_FEE, networkPassphrase: passphrase })
    .addOperation(op).setTimeout(0).build();
  const signed = TransactionBuilder.fromXDR(await sign(tx.toXDR()), passphrase);
  const sent = await server.sendTransaction(signed);
  if (sent.status === "ERROR") throw new Error("The network rejected the conversion.");
  const done = await confirm(server, sent.hash);
  if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS)
    throw new Error("The conversion did not go through; the price may have moved. Try again.");
  return sent.hash;
}

/**
 * Converts `amount` of `sourceAsset` into the settlement asset and adds what arrived to the vault.
 * `slippageBps` bounds the price: the conversion fails rather than deliver less than the quote
 * minus that margin. `onPhase` reports progress for the UI.
 */
export async function convertAndFund(a: {
  source: string; vault: string; token: string; sourceAsset: string; settlementAsset: string;
  amount: bigint; slippageBps?: number; sign: Sign; onPhase?: (p: string) => void;
}) {
  const quote = await quoteConversion({ sourceAsset: a.sourceAsset, destAsset: a.settlementAsset, amount: a.amount });
  const destMin = (quote.destAmount * BigInt(10_000 - (a.slippageBps ?? 100))) / 10_000n;
  const before = await balanceOf(a.source, a.settlementAsset);

  a.onPhase?.("Step 1 of 2: converting. Confirm in your wallet.");
  const convertTx = await submitClassic(a.source, Operation.pathPaymentStrictSend({
    sendAsset: toAsset(a.sourceAsset), sendAmount: toDecimal(a.amount),
    destination: a.source, destAsset: toAsset(a.settlementAsset), destMin: toDecimal(destMin), path: quote.path,
  }), a.sign);

  // Add exactly what the conversion delivered, read from the wallet, not the quote.
  const received = (await balanceOf(a.source, a.settlementAsset)) - before;
  if (received <= 0n) throw new Error("The conversion finished but nothing arrived; nothing was added to the vault.");

  a.onPhase?.("Step 2 of 2: adding it to the vault. Confirm in your wallet.");
  const { hash: fundTx } = await fundVault({ source: a.source, token: a.token, vault: a.vault, amount: received.toString(), sign: a.sign });
  return { received, convertTx, fundTx };
}

/** Moves `amount` stroops from the vault back to the sender. Only the sender can. */
export const reclaim = (a: { source: string; vault: string; amount: string; sign: Sign }) =>
  run(a.source, call(a.vault, "reclaim", [i128(a.amount)]), a.sign);

/** Approves one out-of-policy payment. The API verifies the returned hash before marking a request approved. */
// ponytail: approve_once keeps one slot per payee, so a second approval for the same payee
// overwrites the first until the first payment uses it up.
export const approveOnChain = async (a: { vault: string; payee: string; amount: string; source: string; sign: Sign }) =>
  (await run(a.source, call(a.vault, "approve_once", [addr(a.payee), i128(a.amount)]), a.sign)).hash;
