"use client";
import { ArrowLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { HistoryCard } from "@/components/history-card";
import { ConnectCard, FundCard, ReclaimCard, RulesCard, ShareCard, useWallet } from "@/components/sender-panels";
import { Badge, Card, ErrorText } from "@/components/ui";
import {
  fromStroops, getVault, getVaultState, listRequests, shortAddr,
  type PayRequest, type Vault, type VaultState,
} from "@/lib/api";

export default function VaultPage() {
  const id = useParams<{ id: string }>().id;
  const { address, connectWallet } = useWallet();
  const [vault, setVault] = useState<Vault | null>(null);
  const [state, setState] = useState<VaultState | null>(null);
  const [pending, setPending] = useState<PayRequest[]>([]);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0); // bumps after any change, so the history reloads

  const refresh = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([getVaultState(id), listRequests(id, "pending")]);
      setState(s);
      setPending(p);
      setVersion((v) => v + 1);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  useEffect(() => {
    getVault(id).then(setVault).catch((e: Error) => setError(e.message));
    refresh();
  }, [id, refresh]);

  const isSender = !!address && vault?.sender === address;

  return (
    <section className="mx-auto max-w-2xl space-y-6 py-8">
      <Link href="/sender" className="-my-2 inline-flex items-center gap-1.5 py-2.5 text-sm text-muted hover:text-forest">
        <ArrowLeft className="size-4" /> All vaults
      </Link>

      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Vault {shortAddr(id)}</h1>
          <p className="mt-1 text-sm text-muted">Balance</p>
          <p className="font-display text-4xl font-semibold tracking-tight tabular-nums">
            {state ? fromStroops(state.balance) : "…"} <span className="text-xl text-muted">MUSDC</span>
          </p>
        </div>
        {pending.length > 0 && <Badge tone="gold">{pending.length} waiting for you</Badge>}
      </div>

      <ErrorText>{error}</ErrorText>

      {pending.length > 0 && (
        <Card className="space-y-3">
          <h2 className="font-semibold">Waiting for your approval</h2>
          {pending.map((r) => (
            <Link key={r.id} href={`/sender/approve/${r.id}`} className="group flex items-center justify-between gap-3 border-t border-line pt-3 text-sm">
              <div className="min-w-0">
                <p className="font-medium tabular-nums">{fromStroops(r.amount)} MUSDC to {shortAddr(r.payee)}</p>
                {r.note && <p className="truncate text-muted">{r.note}</p>}
              </div>
              <ChevronRight className="size-4 shrink-0 text-muted transition-transform duration-150 group-hover:translate-x-0.5" />
            </Link>
          ))}
        </Card>
      )}

      {address === null && <ConnectCard onConnect={connectWallet} />}
      {address && vault && !isSender && (
        <p className="rounded-xl bg-danger-tint p-3 text-sm text-danger">
          This vault belongs to a different wallet. Switch to {shortAddr(vault.sender)} in Freighter to manage it.
        </p>
      )}

      {isSender && (
        <>
          <RulesCard address={address} vault={id} rules={state?.rules ?? []} onChanged={refresh} />
          <FundCard address={address} vault={id} onDone={refresh} />
          <ReclaimCard address={address} vault={id} onDone={refresh} />
        </>
      )}
      <HistoryCard vault={id} sender={vault?.sender ?? null} rules={state?.rules ?? []} version={version} />
      <ShareCard vault={id} />
    </section>
  );
}
