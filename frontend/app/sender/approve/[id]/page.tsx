"use client";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { connect } from "@/lib/freighter";
import { fromStroops, getRequest, setRequestStatus, shortAddr, type PayRequest } from "@/lib/api";

export default function Approve() {
  const id = Number(useParams<{ id: string }>().id);
  const [req, setReq] = useState<PayRequest | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getRequest(id).then(setReq).catch((e: Error) => setError(e.message));
  }, [id]);

  async function decide(status: "approved" | "declined") {
    setBusy(true);
    setError("");
    try {
      await connect();
      // ponytail: when the contract bindings land, call vault.approve_once(payee, amount)
      // here and only mark "approved" after it confirms on-chain.
      setReq(await setRequestStatus(id, status));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!req) return <p className="py-10 text-stone-600">{error || "Loading…"}</p>;

  return (
    <section className="space-y-5 py-6">
      <h1 className="text-2xl font-semibold tracking-tight">Approve this payment?</h1>
      <div className="rounded-2xl border border-stone-200 bg-white p-5">
        <p className="text-3xl font-semibold">{fromStroops(req.amount)} MUSDC</p>
        <p className="mt-2 text-sm text-stone-600">To {shortAddr(req.payee)}</p>
        {req.note && <p className="mt-3 rounded-xl bg-stone-100 p-3 text-sm">&ldquo;{req.note}&rdquo;</p>}
      </div>
      {req.status === "pending" ? (
        <div className="flex gap-3">
          <button
            disabled={busy}
            onClick={() => decide("approved")}
            className="flex-1 rounded-xl bg-emerald-700 py-3 font-medium text-white disabled:opacity-50"
          >
            Approve once
          </button>
          <button
            disabled={busy}
            onClick={() => decide("declined")}
            className="flex-1 rounded-xl border border-stone-300 bg-white py-3 font-medium disabled:opacity-50"
          >
            Decline
          </button>
        </div>
      ) : (
        <p className="rounded-xl bg-stone-100 p-3 text-sm">This request is {req.status}.</p>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}
    </section>
  );
}
