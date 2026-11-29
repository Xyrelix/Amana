"use client";
import { ArrowDownLeft, ArrowUpRight, ExternalLink } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { prettyCategory } from "@/components/rule-row";
import { Card, ErrorText } from "@/components/ui";
import { fromStroops, getHistory, shortAddr, type RuleState, type VaultEvent } from "@/lib/api";

// What a movement means, in words, from the vault's point of view.
function describe(e: VaultEvent, sender: string | null, rules: RuleState[]): string {
  const rule = rules.find((r) => r.payee === e.counterparty);
  if (e.kind === "in") {
    if (e.counterparty === sender) return "Added by sender";
    if (e.counterparty === "mint") return "Added (test funds)";
    return `Received from ${shortAddr(e.counterparty)}`;
  }
  if (e.counterparty === sender) return "Taken back by sender";
  if (rule) return `Paid ${prettyCategory(rule.category)}`;
  return `Paid ${shortAddr(e.counterparty)}`;
}

const when = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// Money in and out of a vault, newest first. `version` changes after any action, to reload.
export function HistoryCard({
  vault, sender, rules, version = 0,
}: { vault: string; sender: string | null; rules: RuleState[]; version?: number }) {
  const [events, setEvents] = useState<VaultEvent[] | null>(null);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const h = await getHistory(vault);
      setEvents(h.events);
      setStale(h.stale);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [vault]);

  useEffect(() => {
    load();
  }, [load, version]);

  return (
    <Card className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-semibold">History</h2>
        {stale && <span className="text-xs text-muted">Couldn&apos;t reach Stellar; the newest may be missing</span>}
      </div>
      <ErrorText>{error}</ErrorText>
      {events === null && !error && <p className="text-sm text-muted">Reading the vault&apos;s history from Stellar…</p>}
      {events?.length === 0 && <p className="text-sm text-muted">No payments yet.</p>}
      {events?.map((e) => (
        <div key={e.id} className="flex items-center gap-3 border-t border-line pt-3 text-sm">
          <span className={`grid size-8 shrink-0 place-items-center rounded-full ${e.kind === "in" ? "bg-forest-tint text-forest" : "bg-cream-deep text-muted"}`}>
            {e.kind === "in" ? <ArrowDownLeft className="size-4" /> : <ArrowUpRight className="size-4" />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-medium">{describe(e, sender, rules)}</p>
            <p className="text-xs text-muted">{when(e.at)}</p>
          </div>
          <span className={`tabular-nums font-medium ${e.kind === "in" ? "text-forest" : ""}`}>
            {e.kind === "in" ? "+" : "−"}{fromStroops(e.amount)}
          </span>
          <a
            href={`https://stellar.expert/explorer/testnet/tx/${e.tx_hash}`}
            target="_blank"
            rel="noreferrer"
            aria-label="View transaction"
            className="rounded-md p-1 text-muted transition-colors duration-150 hover:bg-forest-tint hover:text-forest"
          >
            <ExternalLink className="size-3.5" />
          </a>
        </div>
      ))}
    </Card>
  );
}
