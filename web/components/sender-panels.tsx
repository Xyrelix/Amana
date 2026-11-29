"use client";
import { Check, Copy, Plus, Trash2, Wallet } from "lucide-react";
import { useEffect, useState } from "react";
import { PERIODS, RuleRow } from "@/components/rule-row";
import { Button, Card, ErrorText, Input } from "@/components/ui";
import { addPayee, fromStroops, registerVault, toStroops, type RuleState } from "@/lib/api";
import { connect, currentAddress, signXdr } from "@/lib/freighter";

// The Stellar SDK loads only when the sender actually acts, and signing goes through the wallet.
type VaultTx = typeof import("@/lib/vault-tx");
async function withChain<T>(address: string, fn: (vt: VaultTx, sign: (x: string) => Promise<string>) => Promise<T>) {
  return fn(await import("@/lib/vault-tx"), (x) => signXdr(x, address));
}

// ---- Wallet ----------------------------------------------------------------------------------

// undefined while checking, null when not connected.
export function useWallet() {
  const [address, setAddress] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    currentAddress().then(setAddress);
  }, []);
  return { address, connectWallet: async () => setAddress(await connect()) };
}

export function ConnectCard({ onConnect }: { onConnect: () => Promise<void> }) {
  const [error, setError] = useState("");
  return (
    <Card className="space-y-3">
      <div className="flex items-center gap-2">
        <Wallet className="size-4 text-forest" />
        <h2 className="font-semibold">Connect your wallet</h2>
      </div>
      <p className="text-sm text-muted">
        Use the Freighter wallet on Testnet. Every action here is signed by you, and nothing moves without it.
      </p>
      <Button onClick={() => onConnect().catch((e: Error) => setError(e.message))}>Connect Freighter</Button>
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

// ---- Create a vault --------------------------------------------------------------------------

// ponytail: if setup is interrupted after step 1 the new contract is simply left unused (it costs
// nothing); creating again deploys a fresh one.
export function CreateVaultCard({ address, onCreated }: { address: string; onCreated: (vault: string) => void }) {
  const [key, setKey] = useState("");
  const [phase, setPhase] = useState("");
  const [error, setError] = useState("");

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const wasmHash = process.env.NEXT_PUBLIC_VAULT_WASM_HASH;
    const token = process.env.NEXT_PUBLIC_TOKEN_ID;
    const keyHex = key.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(keyHex)) return setError("Paste the recipient's public key: 64 letters and numbers, from their Amana page.");
    if (!wasmHash || !token) return setError("This deployment isn't configured to create vaults.");
    try {
      const vault = await withChain(address, async (vt, sign) => {
        setPhase("Step 1 of 3: creating the vault. Confirm in your wallet.");
        const { vault } = await vt.deployVault({ source: address, wasmHash, sign });
        setPhase("Step 2 of 3: setting it up. Confirm in your wallet.");
        const { hash } = await vt.initVault({ source: address, vault, recipientKeyHex: keyHex, token, sign });
        setPhase("Step 3 of 3: saving.");
        await registerVault({ id: vault, sender: address, recipientKey: keyHex, initTx: hash });
        return vault;
      });
      setKey("");
      onCreated(vault);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPhase("");
    }
  }

  return (
    <Card>
      <form onSubmit={create} className="space-y-3">
        <div>
          <h2 className="font-semibold">Create a vault</h2>
          <p className="text-sm text-muted">
            One vault per family member. Ask them for the public key shown on their Amana page.
          </p>
        </div>
        <Input placeholder="Recipient's public key" aria-label="Recipient's public key" value={key} onChange={(e) => setKey(e.target.value)} />
        <Button disabled={!!phase || !key}>
          <Plus className="size-4" strokeWidth={2} /> {phase ? "Working…" : "Create vault"}
        </Button>
        {phase && <p className="text-sm text-muted">{phase}</p>}
        <ErrorText>{error}</ErrorText>
      </form>
    </Card>
  );
}

// ---- Vault: share, fund, rules ---------------------------------------------------------------

export function ShareCard({ vault }: { vault: string }) {
  const [copied, setCopied] = useState(false);
  // Set after mount: reading window during render would differ from the server's HTML (hydration mismatch).
  const [link, setLink] = useState("");
  useEffect(() => setLink(`${window.location.origin}/recipient?vault=${vault}`), [vault]);
  return (
    <Card className="space-y-2">
      <h2 className="font-semibold">Recipient link</h2>
      <p className="text-sm text-muted">Send this to your family member. It opens their page for this vault.</p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-xl bg-cream-deep px-3 py-2.5 text-xs">{link}</code>
        <Button
          variant="outline"
          aria-label="Copy recipient link"
          onClick={async () => {
            await navigator.clipboard.writeText(link);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
        </Button>
      </div>
    </Card>
  );
}

// Pay in MUSDC directly, or in another asset that a Stellar path payment converts on the way in.
const SOURCE_ASSET = process.env.NEXT_PUBLIC_SOURCE_ASSET; // e.g. "GBPT:G…"; unset = MUSDC only
const SETTLEMENT_ASSET = process.env.NEXT_PUBLIC_SETTLEMENT_ASSET; // e.g. "MUSDC:G…"
const SOURCE_CODE = SOURCE_ASSET?.split(":")[0];

export function FundCard({ address, vault, onDone }: { address: string; vault: string; onDone: () => void }) {
  const canConvert = !!SOURCE_ASSET && !!SETTLEMENT_ASSET;
  const [mode, setMode] = useState<"direct" | "convert">("direct");
  const [amount, setAmount] = useState("");
  const [quote, setQuote] = useState<string | null>(null);
  const [phase, setPhase] = useState("");
  const [done, setDone] = useState("");
  const [error, setError] = useState("");
  const converting = mode === "convert";

  // Live quote while typing, for the convert option.
  useEffect(() => {
    setQuote(null);
    if (!converting || !amount) return;
    let stale = false;
    const t = setTimeout(async () => {
      try {
        const stroops = BigInt(toStroops(amount));
        const vt = await import("@/lib/vault-tx");
        const q = await vt.quoteConversion({ sourceAsset: SOURCE_ASSET!, destAsset: SETTLEMENT_ASSET!, amount: stroops });
        if (!stale) setQuote(fromStroops(q.destAmount.toString()));
      } catch {
        if (!stale) setQuote(null);
      }
    }, 400);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [amount, converting]);

  async function fund(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setDone("");
    const token = process.env.NEXT_PUBLIC_TOKEN_ID;
    if (!token) return setError("This deployment isn't configured to fund vaults.");
    try {
      const stroops = toStroops(amount);
      if (converting) {
        const r = await withChain(address, (vt, sign) => vt.convertAndFund({
          source: address, vault, token, sourceAsset: SOURCE_ASSET!, settlementAsset: SETTLEMENT_ASSET!,
          amount: BigInt(stroops), sign, onPhase: setPhase,
        }));
        setDone(`Added ${fromStroops(r.received.toString())} MUSDC from ${amount} ${SOURCE_CODE}.`);
      } else {
        setPhase("Confirm in your wallet…");
        await withChain(address, (vt, sign) => vt.fundVault({ source: address, token, vault, amount: stroops, sign }));
        setDone(`Added ${amount} MUSDC.`);
      }
      setAmount("");
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPhase("");
    }
  }

  const unit = converting ? SOURCE_CODE : "MUSDC";
  return (
    <Card>
      <form onSubmit={fund} className="space-y-3">
        <div>
          <h2 className="font-semibold">Add money</h2>
          <p className="text-sm text-muted">
            {converting
              ? `Pays in ${SOURCE_CODE} from your wallet. Stellar converts it to MUSDC on the way in.`
              : "Sends MUSDC from your wallet into the vault."}
          </p>
        </div>
        {canConvert && (
          <div role="radiogroup" aria-label="Pay with" className="inline-flex rounded-xl bg-cream-deep p-1 text-sm">
            {(["direct", "convert"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                onClick={() => setMode(m)}
                className={`rounded-lg px-3 py-1.5 font-medium transition-colors duration-150 ${mode === m ? "bg-white text-forest shadow-sm" : "text-muted hover:text-forest"}`}
              >
                {m === "direct" ? "Pay in MUSDC" : `Pay in ${SOURCE_CODE}`}
              </button>
            ))}
          </div>
        )}
        <Input placeholder={`Amount in ${unit}`} aria-label="Amount to add" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        {converting && amount && (
          <p className="text-sm text-muted">
            {quote ? <>About <span className="font-medium text-forest-ink tabular-nums">{quote} MUSDC</span> will be added. If the price moves more than 1%, nothing happens.</> : "Getting a price…"}
          </p>
        )}
        <Button disabled={!!phase || !amount}>{phase ? "Working…" : converting ? "Convert and add" : "Add to vault"}</Button>
        {phase && <p className="text-sm text-muted">{phase}</p>}
        {done && <p className="rounded-xl bg-forest-tint p-3 text-sm">{done}</p>}
        <ErrorText>{error}</ErrorText>
      </form>
    </Card>
  );
}

// Takes money back out of the vault to the sender's wallet (the contract's `reclaim`).
export function ReclaimCard({ address, vault, onDone }: { address: string; vault: string; onDone: () => void }) {
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function reclaim(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const stroops = toStroops(amount);
      await withChain(address, (vt, sign) => vt.reclaim({ source: address, vault, amount: stroops, sign }));
      setAmount("");
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <form onSubmit={reclaim} className="space-y-3">
        <div>
          <h2 className="font-semibold">Take money back</h2>
          <p className="text-sm text-muted">Moves MUSDC from the vault back to your wallet. Only you can do this.</p>
        </div>
        <Input placeholder="Amount in MUSDC" aria-label="Amount to take back" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <Button variant="outline" disabled={busy || !amount}>{busy ? "Confirm in your wallet…" : "Take back"}</Button>
        <ErrorText>{error}</ErrorText>
      </form>
    </Card>
  );
}

export function RulesCard({
  address, vault, rules, onChanged,
}: { address: string; vault: string; rules: RuleState[]; onChanged: () => void }) {
  const [label, setLabel] = useState("");
  const [payee, setPayee] = useState("");
  const [cap, setCap] = useState("");
  const [period, setPeriod] = useState(PERIODS[1].seconds);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    return run(async () => {
      // The on-chain label is a short symbol: lowercase letters, digits and underscores.
      const category = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 32);
      if (!category) throw new Error("Give the rule a name, like School fees.");
      if (!/^[GC][A-Z2-7]{55}$/.test(payee.trim())) throw new Error("Enter the payee's Stellar address (starts with G).");
      const stroops = toStroops(cap);
      await withChain(address, (vt, sign) => vt.setRule({ source: address, vault, payee: payee.trim(), category, cap: stroops, period, sign }));
      await addPayee(vault, payee.trim());
      setLabel(""); setPayee(""); setCap("");
    });
  };

  const remove = (r: RuleState) =>
    run(() => withChain(address, (vt, sign) => vt.removeRule({ source: address, vault, payee: r.payee, sign })).then(() => undefined));

  return (
    <Card className="space-y-5">
      <div>
        <h2 className="font-semibold">Spending rules</h2>
        <p className="text-sm text-muted">The vault only pays these addresses, up to the limit in each period.</p>
      </div>

      {rules.length === 0 && <p className="text-sm text-muted">No rules yet. Add one below.</p>}
      {rules.map((r) => (
        <RuleRow
          key={r.payee}
          rule={r}
          action={
            <button
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-danger transition-colors duration-150 hover:bg-danger-tint disabled:opacity-50"
              disabled={busy}
              onClick={() => remove(r)}
            >
              <Trash2 className="size-3.5" /> Remove
            </button>
          }
        />
      ))}

      <form onSubmit={add} className="space-y-3 border-t border-line pt-4">
        <h3 className="text-sm font-semibold">Add a rule</h3>
        <Input placeholder="Name (e.g. School fees)" aria-label="Rule name" value={label} onChange={(e) => setLabel(e.target.value)} />
        <Input placeholder="Pay to (G… address)" aria-label="Payee address" value={payee} onChange={(e) => setPayee(e.target.value)} />
        <div className="flex gap-2">
          <Input placeholder="Limit in MUSDC" aria-label="Limit" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} />
          <select
            aria-label="Period"
            value={period}
            onChange={(e) => setPeriod(Number(e.target.value))}
            className="h-11 shrink-0 rounded-xl border border-line bg-white px-3 text-sm focus-visible:outline-2 focus-visible:outline-forest/25"
          >
            {PERIODS.map((p) => <option key={p.seconds} value={p.seconds}>{p.label}</option>)}
          </select>
        </div>
        <Button disabled={busy || !label || !payee || !cap}>
          <Plus className="size-4" strokeWidth={2} /> {busy ? "Confirm in your wallet…" : "Add rule"}
        </Button>
        <ErrorText>{error}</ErrorText>
      </form>
    </Card>
  );
}
