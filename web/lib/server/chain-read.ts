import { Address, BASE_FEE, Keypair, Operation, TransactionBuilder, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";

// Read-only contract calls, run as simulations (no fee, no signature). The chain is the source of
// truth for rules, spending and balances; the database only remembers which payees to look up.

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
    // Any existing account works as the simulation source; the relayer's is always funded.
    source: Keypair.fromSecret(need("RELAYER_SECRET")).publicKey(),
  };
}

async function read(contract: string, fn: string, args: xdr.ScVal[]): Promise<unknown> {
  const { server, passphrase, source } = env();
  const tx = new TransactionBuilder(await server.getAccount(source), { fee: BASE_FEE, networkPassphrase: passphrase })
    .addOperation(Operation.invokeContractFunction({ contract, function: fn, args }))
    .setTimeout(0)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`read ${fn} failed: ${sim.error}`);
  return sim.result?.retval ? scValToNative(sim.result.retval) : null;
}

export interface RuleState { payee: string; category: string; cap: string; period: number; spent: string }
export interface VaultState { balance: string; rules: RuleState[] }

export async function vaultState(vault: string, payees: string[]): Promise<VaultState> {
  const { token } = env();
  const addr = (a: string) => Address.fromString(a).toScVal();
  const [balance, ...rules] = await Promise.all([
    read(token, "balance", [addr(vault)]),
    ...payees.map(async (payee) => {
      const rule = (await read(vault, "rule_of", [addr(payee)])) as { category: string; cap: bigint; period: bigint } | null;
      if (!rule) return null; // payee was indexed but has no rule on-chain (removed, or never set)
      const spent = (await read(vault, "spent_of", [addr(payee)])) as bigint;
      return { payee, category: rule.category, cap: String(rule.cap), period: Number(rule.period), spent: String(spent) };
    }),
  ]);
  return { balance: String(balance), rules: rules.filter((r): r is RuleState => r !== null) };
}
