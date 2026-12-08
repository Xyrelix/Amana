import type { ReactNode } from "react";
import { fromStroops, shortAddr, type RuleState } from "@/lib/api";

export const PERIODS = [
  { label: "Per day", seconds: 86_400 },
  { label: "Per week", seconds: 604_800 },
  { label: "Per month", seconds: 2_592_000 },
  { label: "Per term (3 months)", seconds: 7_776_000 },
];

export const periodLabel = (s: number) =>
  PERIODS.find((p) => p.seconds === s)?.label.toLowerCase() ?? `every ${Math.round(s / 86400)} days`;

// On-chain categories are short symbols like "school_fees"; show them as words.
export const prettyCategory = (category: string) => {
  const t = category.replace(/_/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

// One rule, as both the sender and the recipient see it: how much is left this period.
export function RuleRow({ rule, action }: { rule: RuleState; action?: ReactNode }) {
  const left = BigInt(rule.cap) - BigInt(rule.spent);
  const shown = left < 0n ? 0n : left;
  const pct = Number((shown * 100n) / BigInt(rule.cap));
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm">
        <span className="font-medium">{prettyCategory(rule.category)}</span>
        <span className="text-muted tabular-nums">
          {fromStroops(String(shown))} of {fromStroops(rule.cap)} left {periodLabel(rule.period)}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-cream-deep">
        <div className="h-full rounded-full bg-forest" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
      </div>
      <div className="flex items-center justify-between text-xs text-muted">
        <span>Pays {shortAddr(rule.payee)} only</span>
        {action}
      </div>
    </div>
  );
}
