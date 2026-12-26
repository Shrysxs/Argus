import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { VoteBadge } from "./vote-badge";
import { formatDateTime, timeAgo } from "@/lib/format";
import { AssetIcon, getAssetName } from "./asset-icon";

export interface DecisionRowData {
  id: string;
  asset: string;
  recommendation: string;
  confidence: number;
  disagreement?: boolean;
  sealed?: boolean;
  status?: string;
  createdAt: Date | string;
  sealedAt?: Date | string | null;
  outcome?: { correct: boolean | null; returnPct: number | null } | null;
}

export function DecisionRow({ d, showSeal = false }: { d: DecisionRowData; showSeal?: boolean }) {
  const when = d.sealedAt ?? d.createdAt;
  const name = getAssetName(d.asset);
  return (
    <li>
      <Link
        href={`/d/${d.id}`}
        className="grid grid-cols-[minmax(0,1fr)_7.25rem_5rem] items-center gap-2 px-3 py-3 transition-colors hover:bg-surface-2 focus-visible:-outline-offset-2 sm:grid-cols-[10rem_minmax(0,1fr)_8rem] sm:gap-3 sm:px-4"
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <AssetIcon symbol={d.asset} size={32} />
          <span className="min-w-0">
            <span className="block truncate font-ticker text-sm font-semibold tracking-[-0.01em]">{d.asset}</span>
            {name && <span className="block truncate text-xs text-muted-foreground" title={name}>{name}</span>}
          </span>
        </span>
        <span className="grid justify-items-start gap-1 sm:grid-cols-[7rem_minmax(0,1fr)] sm:items-center">
          <VoteBadge vote={d.recommendation} />
          <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span className="tabular font-mono text-foreground">{d.confidence.toFixed(1)}%</span>
            {d.disagreement && d.recommendation !== "NONE" && <span className="hidden text-warning md:inline">Split</span>}
            {d.status === "no_quorum" && <span className="text-destructive">No quorum</span>}
            {d.outcome && d.outcome.correct !== null && (
              <span className={d.outcome.correct ? "text-success" : "text-destructive"}>
                {d.outcome.correct ? "Correct" : "Wrong"}
              </span>
            )}
          </span>
        </span>
        <span className="flex items-center justify-end gap-1.5 text-right text-xs text-muted-foreground" title={formatDateTime(when)}>
          {showSeal && d.sealed && <ShieldCheck className="size-3.5 shrink-0 text-success" aria-label="Sealed on-chain" />}
          <span>{timeAgo(when)}</span>
        </span>
      </Link>
    </li>
  );
}
