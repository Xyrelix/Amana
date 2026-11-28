"use client";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button, Card, ErrorText, Input } from "@/components/ui";
import { fromStroops, listRequests, shortAddr, type PayRequest } from "@/lib/api";

// ponytail: vault id is pasted for now; create/fund/rules arrive with the contract bindings
export default function Sender() {
  const [vault, setVault] = useState("");
  const [requests, setRequests] = useState<PayRequest[] | null>(null);
  const [error, setError] = useState("");

  async function load(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      setRequests(await listRequests(vault.trim(), "pending"));
    } catch (err) {
      setRequests(null);
      setError((err as Error).message);
    }
  }

  return (
    <section className="mx-auto max-w-2xl space-y-6 py-8">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Sender console</h1>
        <p className="mt-1.5 text-muted">Review payments your family member has asked you to approve.</p>
      </div>
      <form onSubmit={load} className="flex gap-2">
        <Input
          value={vault}
          onChange={(e) => setVault(e.target.value)}
          placeholder="Vault contract id (C…)"
          aria-label="Vault contract id"
        />
        <Button>Load</Button>
      </form>
      <ErrorText>{error}</ErrorText>
      {requests && (
        <div className="space-y-3">
          <h2 className="font-semibold">Waiting for your approval</h2>
          {requests.length === 0 && <p className="text-sm text-muted">Nothing pending.</p>}
          {requests.map((r) => (
            <Link key={r.id} href={`/sender/approve/${r.id}`} className="group block">
              <Card className="flex items-center justify-between gap-4 transition-colors duration-150 group-hover:border-forest/40">
                <div className="min-w-0">
                  <p className="font-semibold tabular-nums">{fromStroops(r.amount)} MUSDC</p>
                  <p className="text-sm text-muted">to {shortAddr(r.payee)}</p>
                  {r.note && <p className="mt-1 truncate text-sm">{r.note}</p>}
                </div>
                <ChevronRight className="size-5 shrink-0 text-muted transition-transform duration-150 group-hover:translate-x-0.5" />
              </Card>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
