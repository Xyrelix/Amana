"use client";
import { useCallback, useEffect, useState } from "react";
import {
  cashOut, createRequest, fromStroops, listRequests, shortAddr, toStroops,
  type PayRequest, type Withdrawal,
} from "@/lib/api";

const input = "w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm";
const button = "rounded-xl bg-stone-900 px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50";
const card = "space-y-3 rounded-2xl border border-stone-200 bg-white p-5";

const STATUS_TEXT: Record<PayRequest["status"], string> = {
  pending: "Waiting for sender",
  approved: "Approved, you can pay now",
  declined: "Declined",
  used: "Paid",
};

// ponytail: vault comes from ?vault=C... in the link the sender shares; balances, rule
// status and in-policy payments arrive with the relayer and contract bindings.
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
      <p className="py-10 text-stone-600">
        Open the link your sender shared. It looks like <code>/recipient?vault=C…</code>
      </p>
    );

  return (
    <section className="space-y-6 py-6">
      <h1 className="text-2xl font-semibold tracking-tight">Your vault</h1>
      {error && <p className="text-sm text-red-700">{error}</p>}
      <AskSender vault={vault} onSent={() => refresh(vault)} />
      <div className={card}>
        <h2 className="font-medium">Your requests</h2>
        {requests.length === 0 && <p className="text-sm text-stone-600">No requests yet.</p>}
        {requests.map((r) => (
          <div key={r.id} className="flex justify-between border-t border-stone-100 pt-3 text-sm">
            <span>
              {fromStroops(r.amount)} MUSDC to {shortAddr(r.payee)}
            </span>
            <span className="text-stone-500">{STATUS_TEXT[r.status]}</span>
          </div>
        ))}
      </div>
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
    <form onSubmit={submit} className={card}>
      <h2 className="font-medium">Ask your sender</h2>
      <p className="text-sm text-stone-600">For a payment outside your usual rules.</p>
      <input className={input} placeholder="Pay to (G… address)" value={payee} onChange={(e) => setPayee(e.target.value)} />
      <input className={input} placeholder="Amount in MUSDC" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      <input className={input} placeholder="What is it for?" value={note} onChange={(e) => setNote(e.target.value)} />
      {error && <p className="text-sm text-red-700">{error}</p>}
      <button className={button} disabled={busy}>Send request</button>
    </form>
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
    <form onSubmit={submit} className={card}>
      <div className="flex items-center justify-between">
        <h2 className="font-medium">Cash out</h2>
        <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
          Simulated
        </span>
      </div>
      <p className="text-sm text-stone-600">
        This is a demo. No real money moves and no bank account is paid.
      </p>
      <input className={input} placeholder="Your Stellar address (G…)" value={account} onChange={(e) => setAccount(e.target.value)} />
      <input className={input} placeholder="Amount in MUSDC" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      {error && <p className="text-sm text-red-700">{error}</p>}
      <button className={button} disabled={busy}>Cash out</button>
      {result && (
        <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">
          Simulated payout of {Number(result.fiatAmount).toLocaleString("en-US")} {result.fiatCurrency}{" "}
          ({result.status}). Reference {result.id}.
        </p>
      )}
    </form>
  );
}
