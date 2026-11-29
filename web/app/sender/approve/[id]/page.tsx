"use client";
import { Check, X } from "lucide-react";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge, Button, Card, ErrorText } from "@/components/ui";
import { connect, signText, signXdr } from "@/lib/freighter";
import {
  approveRequest, declineMessage, declineRequest, fromStroops, getRequest, getVault, shortAddr, type PayRequest,
} from "@/lib/api";

export default function Approve() {
  const id = Number(useParams<{ id: string }>().id);
  const [req, setReq] = useState<PayRequest | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState("");

  useEffect(() => {
    getRequest(id).then(setReq).catch((e: Error) => setError(e.message));
  }, [id]);

  async function run(fn: () => Promise<PayRequest>) {
    setBusy(true);
    setError("");
    try {
      setReq(await fn());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setPhase("");
    }
  }

  // Approve on-chain first; the request is only marked approved once the server has verified the
  // transaction against the ledger, so the app can never show an approval the vault doesn't have.
  // Both actions need the vault's own sender, connected in Freighter.
  async function senderWallet(r: PayRequest) {
    setPhase("Connecting your wallet…");
    const address = await connect();
    const vault = await getVault(r.vault);
    if (vault.sender !== address)
      throw new Error("This vault belongs to a different wallet. Switch to the sender's account in Freighter.");
    return address;
  }

  const approve = (r: PayRequest) =>
    run(async () => {
      const address = await senderWallet(r);
      setPhase("Confirm in your wallet…");
      const { approveOnChain } = await import("@/lib/vault-tx");
      const hash = await approveOnChain({
        vault: r.vault, payee: r.payee, amount: r.amount, source: address,
        sign: (xdr) => signXdr(xdr, address),
      });
      setPhase("Recording your approval…");
      return approveRequest(id, hash);
    });

  // Declining moves no money, so it's a signed message rather than a transaction (no fee).
  const decline = (r: PayRequest) =>
    run(async () => {
      const address = await senderWallet(r);
      setPhase("Confirm in your wallet…");
      const signature = await signText(declineMessage(id, r.vault), address);
      return declineRequest(id, signature);
    });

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
          <Button size="lg" className="flex-1" disabled={busy} onClick={() => approve(req)}>
            <Check className="size-4" strokeWidth={2.25} /> {phase || "Approve once"}
          </Button>
          <Button size="lg" variant="outline" className="flex-1" disabled={busy} onClick={() => decline(req)}>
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
