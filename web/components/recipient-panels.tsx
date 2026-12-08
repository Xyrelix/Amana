"use client";
import type { Keypair } from "@stellar/stellar-sdk";
import { Check, Copy, ExternalLink, KeyRound, SendHorizontal, ShieldAlert, ShieldCheck, Wallet } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Button, Card, ErrorText, Input } from "@/components/ui";
import { ApiError, createRequest, getAccountStatus, shortAddr, toStroops, type AccountStatus, type PayRequest } from "@/lib/api";
import { createKey, importKey, pay, publicKeyHex, removeKey, setUpAccount } from "@/lib/recipient-key";

const explorer = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;

function TxLink({ hash }: { hash: string }) {
  return (
    <a
      href={explorer(hash)}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 font-medium text-forest underline underline-offset-2"
    >
      View transaction <ExternalLink className="size-3.5" />
    </a>
  );
}

// ---- Signing key -----------------------------------------------------------------------------

export function SigningKeyCard({
  kp, loadError, onRetry, vaultKeyHex, onChange,
}: {
  kp: Keypair | null | undefined; // undefined = still loading
  loadError: string;
  onRetry: () => void;
  vaultKeyHex: string | null;
  onChange: (kp: Keypair | null) => void;
}) {
  const [secret, setSecret] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  async function run(fn: () => Promise<Keypair>) {
    setError("");
    try {
      onChange(await fn());
      setSecret("");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  // Never offer "Create a key" while a load error is unresolved: it could overwrite a good key.
  if (loadError)
    return (
      <Card className="space-y-3">
        <h2 className="font-semibold">Your signing key</h2>
        <ErrorText>{`We couldn't load your signing key: ${loadError}`}</ErrorText>
        <p className="text-sm text-muted">Your key is still saved in this browser. Try again.</p>
        <Button onClick={onRetry}>Try again</Button>
      </Card>
    );

  if (kp === undefined)
    return (
      <Card>
        <p className="text-sm text-muted">Loading your signing key…</p>
      </Card>
    );

  if (!kp)
    return (
      <Card className="space-y-3">
        <div className="flex items-center gap-2">
          <KeyRound className="size-4 text-forest" />
          <h2 className="font-semibold">Your signing key</h2>
        </div>
        <p className="text-sm text-muted">
          You approve payments by signing with a key kept in this browser. It never leaves your device.
        </p>
        <Button onClick={() => run(createKey)}>Create a key</Button>
        <div className="flex gap-2">
          <Input
            type="password"
            placeholder="Or paste an existing secret key (S…)"
            aria-label="Secret key"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
          />
          <Button variant="outline" disabled={!secret} onClick={() => run(() => importKey(secret))}>
            Import
          </Button>
        </div>
        <ErrorText>{error}</ErrorText>
      </Card>
    );

  const hex = publicKeyHex(kp);
  const matches = vaultKeyHex ? vaultKeyHex.toLowerCase() === hex : null;

  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <KeyRound className="size-4 text-forest" />
          <h2 className="font-semibold">Your signing key</h2>
        </div>
        {matches === true && (
          <Badge tone="green"><ShieldCheck className="size-3.5" /> Matches this vault</Badge>
        )}
        {matches === false && (
          <Badge tone="danger"><ShieldAlert className="size-3.5" /> Not this vault&apos;s key</Badge>
        )}
      </div>
      {matches === false && (
        <p className="text-sm text-danger">
          This vault was set up for a different key, so the vault will refuse your payments. Import the
          right key, or ask your sender to set up a vault for this one.
        </p>
      )}
      <p className="text-sm text-muted">Share this public key with your sender when they set up your vault.</p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-xl bg-cream-deep px-3 py-2.5 text-xs">{hex}</code>
        <Button
          variant="outline"
          aria-label="Copy public key"
          onClick={async () => {
            await navigator.clipboard.writeText(hex);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
        </Button>
      </div>
      {showSecret && (
        <p className="rounded-xl bg-gold-tint p-3 text-xs break-all text-forest-ink">
          Back this up somewhere safe. Anyone with it can spend within your vault&apos;s rules: {kp.secret()}
        </p>
      )}
      <div className="flex gap-2">
        <Button variant="ghost" onClick={() => setShowSecret((s) => !s)}>
          {showSecret ? "Hide backup" : "Show backup"}
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            if (confirm("Remove this key from the browser? Without a backup you can't get it back.")) {
              removeKey();
              onChange(null);
            }
          }}
        >
          Remove key
        </Button>
      </div>
    </Card>
  );
}

// ---- Pay -------------------------------------------------------------------------------------

export function PayCard({
  vault, kp, payTo, onDone,
}: { vault: string; kp: Keypair | null; payTo?: string; onDone: () => void }) {
  const [payee, setPayee] = useState("");
  // A rule's Pay button fills in its payee.
  useEffect(() => {
    if (payTo) setPayee(payTo);
  }, [payTo]);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | Error | null>(null);
  const [hash, setHash] = useState("");
  const [asked, setAsked] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!kp) return;
    setBusy(true);
    setError(null);
    setHash("");
    setAsked(false);
    try {
      const stroops = toStroops(amount);
      setHash((await pay(kp, { vault, payee: payee.trim(), amount: stroops })).hash);
      setPayee(""); setAmount("");
      onDone();
    } catch (err) {
      setError(err as Error);
    } finally {
      setBusy(false);
    }
  }

  // When the vault says no because the payee or amount is outside the rules, offer the sender flow.
  const code = error instanceof ApiError ? error.code : undefined;
  const canAsk = code === "NotAllowed" || code === "OverCap";

  async function askSender() {
    try {
      await createRequest({ vault, payee: payee.trim(), amount: toStroops(amount), note: "Requested after a declined payment" });
      setAsked(true);
      onDone();
    } catch (err) {
      setError(err as Error);
    }
  }

  return (
    <Card id="pay" className="scroll-mt-6">
      <form onSubmit={submit} className="space-y-3">
        <div>
          <h2 className="font-semibold">Pay from your vault</h2>
          <p className="text-sm text-muted">The vault checks every payment against your sender&apos;s rules.</p>
        </div>
        <Input placeholder="Pay to (G… address)" aria-label="Pay to" value={payee} onChange={(e) => setPayee(e.target.value)} />
        <Input id="pay-amount" placeholder="Amount in MUSDC" aria-label="Amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <Button disabled={busy || !kp || !payee || !amount}>
          <SendHorizontal className="size-4" strokeWidth={2} /> {busy ? "Paying…" : "Pay"}
        </Button>
        {!kp && <p className="text-sm text-muted">Create or import your signing key first.</p>}
        <ErrorText>{error?.message}</ErrorText>
        {canAsk && !asked && (
          <Button type="button" variant="outline" onClick={askSender}>Ask your sender to approve it</Button>
        )}
        {asked && <p className="rounded-xl bg-forest-tint p-3 text-sm">Request sent. You&apos;ll see it below once your sender decides.</p>}
        {hash && (
          <p className="rounded-xl bg-forest-tint p-3 text-sm">
            Payment sent. <TxLink hash={hash} />
          </p>
        )}
      </form>
    </Card>
  );
}

// ---- Pay an approved request -----------------------------------------------------------------

export function PayApproved({ kp, request, onPaid }: { kp: Keypair | null; request: PayRequest; onPaid: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function go() {
    if (!kp) return;
    setBusy(true);
    setError("");
    try {
      await pay(kp, { vault: request.vault, payee: request.payee, amount: request.amount }, request.id);
      onPaid();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button disabled={busy || !kp} onClick={go}>{busy ? "Paying…" : "Pay now"}</Button>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

// ---- The recipient's own account ---------------------------------------------------------------

// The account your allowance is paid to and cash-out starts from. Amana sets it up and pays its
// network reserves, so it works without any XLM.
export function AccountCard({
  vault, kp, onStatus,
}: { vault: string; kp: Keypair | null; onStatus: (s: AccountStatus) => void }) {
  const [status, setStatus] = useState<AccountStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    try {
      const s = await getAccountStatus(vault);
      setStatus(s);
      onStatus(s);
    } catch (err) {
      setError((err as Error).message);
    }
  }
  useEffect(() => { load(); }, [vault]);

  async function setUp() {
    if (!kp) return;
    setBusy(true);
    setError("");
    try {
      await setUpAccount(kp, vault);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Your account</h2>
        {status && <Badge tone={status.ready ? "green" : "gold"}>{status.ready ? "Ready" : "Not set up"}</Badge>}
      </div>
      <p className="text-sm text-muted">
        Where your allowance arrives and cash-out starts. Amana sets it up and pays the network
        reserve, so you never need XLM.
      </p>
      {status && (
        <p className="text-sm">
          <span className="font-mono">{shortAddr(status.account)}</span>
          {status.ready && status.balance !== null && (
            <span className="tabular-nums"> · {Number(status.balance).toLocaleString("en-US", { maximumFractionDigits: 7 })} MUSDC</span>
          )}
        </p>
      )}
      {status && !status.ready && (
        <>
          <Button onClick={setUp} disabled={busy || !kp}>
            <Wallet className="size-4" strokeWidth={2} /> {busy ? "Setting up…" : "Set up my account"}
          </Button>
          {!kp && <p className="text-sm text-muted">Create or import your signing key first.</p>}
        </>
      )}
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}
