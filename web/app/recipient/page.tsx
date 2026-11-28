"use client";
import { Banknote, Send } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card, ErrorText, Input } from "@/components/ui";
import {
  cashOut, createRequest, fromStroops, listRequests, shortAddr, toStroops,
  type PayRequest, type Withdrawal,
} from "@/lib/api";

const STATUS: Record<PayRequest["status"], { text: string; tone: "gold" | "green" | "danger" | "neutral" }> = {
  pending: { text: "Waiting for sender", tone: "gold" },
  approved: { text: "Approved, you can pay now", tone: "green" },
  declined: { text: "Declined", tone: "danger" },
  used: { text: "Paid", tone: "neutral" },
};

// ponytail: vault comes from ?vault=C... in the link the sender shares; balances, rule
// status and in-policy payments arrive with in-browser signing on top of /api/relay/*.
export default function Recipient() {
  const [vault, setVault] = useState("");
  const [requests, setRequests] = useState<PayRequest[]>([]);
  const [error, setError] = useState("");

  const refresh = useCallback(async (v: string) => {
    try {
      setRequests(await listRequests(v));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get("vault") ?? "";
    setVault(v);
    if (v) refresh(v);
  }, [refresh]);

  if (!vault)
    return (
      <p className="mx-auto max-w-md py-12 text-muted">
        Open the link your sender shared. It looks like <code className="rounded bg-cream-deep px-1.5 py-0.5">/recipient?vault=C…</code>
      </p>
    );

  return (
    <section className="mx-auto max-w-2xl space-y-6 py-8">
      <h1 className="text-3xl font-semibold tracking-tight">Your vault</h1>
      <ErrorText>{error}</ErrorText>
      <AskSender vault={vault} onSent={() => refresh(vault)} />
      <Card className="space-y-3">
        <h2 className="font-semibold">Your requests</h2>
        {requests.length === 0 && <p className="text-sm text-muted">No requests yet.</p>}
        {requests.map((r) => (
          <div key={r.id} className="flex items-center justify-between gap-3 border-t border-line pt-3 text-sm">
            <span className="tabular-nums">
              {fromStroops(r.amount)} MUSDC to {shortAddr(r.payee)}
            </span>
            <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].text}</Badge>
          </div>
        ))}
      </Card>
      <CashOut />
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

function CashOut() {
  const [account, setAccount] = useState("");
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
