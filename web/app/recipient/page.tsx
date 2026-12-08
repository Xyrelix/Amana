"use client";
import type { Keypair } from "@stellar/stellar-sdk";
import { Banknote, Send } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { HistoryCard } from "@/components/history-card";
import { AccountCard, PayApproved, PayCard, SigningKeyCard } from "@/components/recipient-panels";
import { RuleRow } from "@/components/rule-row";
import { Badge, Button, Card, ErrorText, Input } from "@/components/ui";
import {
  cashOut, createRequest, fromStroops, getVault, getVaultState, listRequests, shortAddr, toStroops,
  type PayRequest, type VaultState, type Withdrawal,
} from "@/lib/api";
import { loadKey } from "@/lib/recipient-key";

const STATUS: Record<PayRequest["status"], { text: string; tone: "gold" | "green" | "danger" | "neutral" }> = {
  pending: { text: "Waiting for sender", tone: "gold" },
  approved: { text: "Approved, you can pay now", tone: "green" },
  declined: { text: "Declined", tone: "danger" },
  used: { text: "Paid", tone: "neutral" },
};

// The vault comes from ?vault=C... in the link the sender shares.
export default function Recipient() {
  const [vault, setVault] = useState("");
  const [requests, setRequests] = useState<PayRequest[]>([]);
  const [state, setState] = useState<VaultState | null>(null);
  const [payTo, setPayTo] = useState("");
  const [sender, setSender] = useState<string | null>(null);
  const [version, setVersion] = useState(0); // bumps after any change, so the history reloads
  // undefined while the key loads, null when there is none. A failed load is its own state so the
  // page never offers to create a key (and overwrite a good one) just because loading broke.
  const [kp, setKp] = useState<Keypair | null | undefined>(undefined);
  const [keyError, setKeyError] = useState("");
  const [vaultKeyHex, setVaultKeyHex] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [ownAccount, setOwnAccount] = useState("");

  const readKey = useCallback(() => {
    setKeyError("");
    loadKey()
      .then(setKp)
      .catch((e: Error) => setKeyError(e.message || "Couldn't load your signing key."));
  }, []);

  // Requests from the app's database; balance and rule status straight from the chain.
  const refresh = useCallback(async (v: string) => {
    try {
      const [r, s] = await Promise.all([listRequests(v), getVaultState(v)]);
      setRequests(r);
      setState(s);
      setVersion((x) => x + 1);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get("vault") ?? "";
    setVault(v);
    readKey();
    if (v) {
      refresh(v);
      getVault(v)
        .then((x) => {
          setVaultKeyHex(x.recipient_key);
          setSender(x.sender);
        })
        .catch(() => setVaultKeyHex(null));
    }
  }, [refresh, readKey]);

  if (!vault)
    return (
      <p className="mx-auto max-w-md py-12 text-muted">
        Open the link your sender shared. It looks like <code className="rounded bg-cream-deep px-1.5 py-0.5">/recipient?vault=C…</code>
      </p>
    );

  return (
    <section className="mx-auto max-w-2xl space-y-6 py-8">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Your vault</h1>
        <p className="mt-1 text-sm text-muted">Available</p>
        <p className="font-display text-4xl font-semibold tracking-tight tabular-nums">
          {state ? fromStroops(state.balance) : "…"} <span className="text-xl text-muted">MUSDC</span>
        </p>
      </div>
      <ErrorText>{error}</ErrorText>
      <Card className="space-y-5">
        <div>
          <h2 className="font-semibold">What you can pay</h2>
          <p className="text-sm text-muted">Set by your sender. Anything else needs their approval.</p>
        </div>
        {state?.rules.length === 0 && <p className="text-sm text-muted">No rules yet. Ask your sender to add some.</p>}
        {state?.rules.map((r) => (
          <RuleRow
            key={r.payee}
            rule={r}
            action={
              <button
                className="-my-2 min-h-10 rounded-md px-3 font-medium text-forest transition-colors duration-150 hover:bg-forest-tint"
                onClick={() => {
                  setPayTo(r.payee);
                  // The form is further down on a phone: bring it up and go straight to the amount.
                  document.getElementById("pay")?.scrollIntoView({ behavior: "smooth", block: "start" });
                  document.getElementById("pay-amount")?.focus({ preventScroll: true });
                }}
              >
                Pay
              </button>
            }
          />
        ))}
      </Card>
      <SigningKeyCard kp={kp} loadError={keyError} onRetry={readKey} vaultKeyHex={vaultKeyHex} onChange={setKp} />
      <PayCard vault={vault} kp={kp ?? null} payTo={payTo} onDone={() => refresh(vault)} />
      <AskSender vault={vault} onSent={() => refresh(vault)} />
      <Card className="space-y-3">
        <h2 className="font-semibold">Your requests</h2>
        {requests.length === 0 && <p className="text-sm text-muted">No requests yet.</p>}
        {requests.map((r) => (
          <div key={r.id} className="flex items-center justify-between gap-3 border-t border-line pt-3 text-sm">
            <div className="space-y-1.5">
              <p className="tabular-nums">
                {fromStroops(r.amount)} MUSDC to {shortAddr(r.payee)}
              </p>
              <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].text}</Badge>
            </div>
            {r.status === "approved" && <PayApproved kp={kp ?? null} request={r} onPaid={() => refresh(vault)} />}
          </div>
        ))}
      </Card>
      <HistoryCard vault={vault} sender={sender} rules={state?.rules ?? []} version={version} />
      <AccountCard vault={vault} kp={kp ?? null} onStatus={(s) => setOwnAccount(s.ready ? s.account : "")} />
      <CashOut ownAccount={ownAccount} />
    </section>
  );
}

function AskSender({ vault, onSent }: { vault: string; onSent: () => void }) {
  const [payee, setPayee] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await createRequest({ vault, payee: payee.trim(), amount: toStroops(amount), note });
      setPayee(""); setAmount(""); setNote("");
      onSent();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <form onSubmit={submit} className="space-y-3">
        <div>
          <h2 className="font-semibold">Ask your sender</h2>
          <p className="text-sm text-muted">For a payment outside your usual rules.</p>
        </div>
        <Input placeholder="Pay to (G… address)" aria-label="Pay to" value={payee} onChange={(e) => setPayee(e.target.value)} />
        <Input placeholder="Amount in MUSDC" aria-label="Amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <Input placeholder="What is it for?" aria-label="Note" value={note} onChange={(e) => setNote(e.target.value)} />
        <ErrorText>{error}</ErrorText>
        <Button disabled={busy}>
          <Send className="size-4" strokeWidth={2} /> Send request
        </Button>
      </form>
    </Card>
  );
}

function CashOut({ ownAccount }: { ownAccount: string }) {
  const [account, setAccount] = useState("");
  // Prefill with the recipient's own account once it's set up.
  useEffect(() => {
    if (ownAccount) setAccount((a) => a || ownAccount);
  }, [ownAccount]);
  const [amount, setAmount] = useState("");
  const [result, setResult] = useState<Withdrawal | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      setResult(await cashOut({ account: account.trim(), asset: "MUSDC", amount: toStroops(amount) }));
    } catch (err) {
      setResult(null);
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <form onSubmit={submit} className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Cash out</h2>
          <Badge tone="gold">Simulated</Badge>
        </div>
        <p className="text-sm text-muted">This is a demo. No real money moves and no bank account is paid.</p>
        <Input placeholder="Your Stellar address (G…)" aria-label="Your Stellar address" value={account} onChange={(e) => setAccount(e.target.value)} />
        <Input placeholder="Amount in MUSDC" aria-label="Amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <ErrorText>{error}</ErrorText>
        <Button disabled={busy}>
          <Banknote className="size-4" strokeWidth={2} /> Cash out
        </Button>
        {result && (
          <p className="rounded-xl bg-forest-tint p-3 text-sm text-forest-ink">
            Simulated payout of {Number(result.fiatAmount).toLocaleString("en-US")} {result.fiatCurrency} (
            {result.status}). Reference {result.id}.
          </p>
        )}
      </form>
    </Card>
  );
}
