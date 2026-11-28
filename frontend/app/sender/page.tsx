"use client";
import { useState } from "react";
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
    <section className="space-y-6 py-6">
      <h1 className="text-2xl font-semibold tracking-tight">Sender console</h1>
      <form onSubmit={load} className="flex gap-2">
        <input
          value={vault}
          onChange={(e) => setVault(e.target.value)}
          placeholder="Vault contract id (C…)"
          className="min-w-0 flex-1 rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm"
        />
        <button className="rounded-xl bg-stone-900 px-4 py-2 text-sm font-medium text-white">
          Load
        </button>
      </form>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {requests && (
        <div className="space-y-3">
          <h2 className="font-medium">Waiting for your approval</h2>
          {requests.length === 0 && <p className="text-sm text-stone-600">Nothing pending.</p>}
          {requests.map((r) => (
            <a
              key={r.id}
              href={`/sender/approve/${r.id}`}
              className="block rounded-2xl border border-stone-200 bg-white p-4 hover:border-stone-400"
            >
              <div className="flex justify-between">
                <span className="font-medium">{fromStroops(r.amount)} MUSDC</span>
                <span className="text-sm text-stone-500">to {shortAddr(r.payee)}</span>
              </div>
              {r.note && <p className="mt-1 text-sm text-stone-600">{r.note}</p>}
            </a>
          ))}
        </div>
      )}
    </section>
  );
}
