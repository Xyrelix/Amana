"use client";
import { Check, X } from "lucide-react";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge, Button, Card, ErrorText } from "@/components/ui";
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

  if (!req) return <p className="mx-auto max-w-md py-12 text-muted">{error || "Loading…"}</p>;

  return (
    <section className="mx-auto max-w-md space-y-5 py-8">
      <h1 className="text-3xl font-semibold tracking-tight">Approve this payment?</h1>
      <Card className="space-y-3 p-6">
        <p className="font-display text-4xl font-semibold tracking-tight tabular-nums">
          {fromStroops(req.amount)} <span className="text-xl text-muted">MUSDC</span>
        </p>
        <p className="text-sm text-muted">To {shortAddr(req.payee)}</p>
        {req.note && <p className="rounded-xl bg-cream-deep p-3 text-sm">&ldquo;{req.note}&rdquo;</p>}
      </Card>
      {req.status === "pending" ? (
        <div className="flex gap-3">
          <Button size="lg" className="flex-1" disabled={busy} onClick={() => decide("approved")}>
            <Check className="size-4" strokeWidth={2.25} /> Approve once
          </Button>
          <Button size="lg" variant="outline" className="flex-1" disabled={busy} onClick={() => decide("declined")}>
            <X className="size-4" strokeWidth={2.25} /> Decline
          </Button>
        </div>
      ) : (
        <p className="flex items-center gap-2 text-sm">
          This request is <Badge tone={req.status === "declined" ? "danger" : "green"}>{req.status}</Badge>
        </p>
      )}
      <ErrorText>{error}</ErrorText>
    </section>
  );
}
