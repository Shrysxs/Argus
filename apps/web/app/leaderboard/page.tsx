import type { Metadata } from "next";
import { TableScene } from "@/components/scenes";
import Link from "next/link";
import { cachedLeaderboard } from "@/lib/public-data";
import { OUTCOME_HORIZON_DAYS } from "@/lib/outcomes";
import { MAX_OUTCOMES } from "@/lib/leaderboard";
import { agentById } from "@/lib/agents";
import { AgentAvatar } from "@/components/agent-avatar";
import { PageContainer, PageHeader } from "@/components/page-header";
import { LiveRefresh } from "@/components/live-refresh";

export const metadata: Metadata = {
  title: "Agent leaderboard",
  description: "Public, outcome-scored track records for every Argus analyst: hit rate, Brier score and reputation index.",
};

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

function Streak({ recent }: { recent: boolean[] }) {
  if (recent.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <span>
      <span className="sr-only">Recent calls: {recent.map((ok) => ok ? "correct" : "wrong").join(", ")}</span>
      <span className="inline-flex gap-0.5" aria-hidden="true">
        {recent.map((ok, i) => (
          <span key={i} className={`h-3 w-1.5 rounded-[1px] ${ok ? "bg-success" : "bg-destructive/70"}`} title={ok ? "Correct" : "Wrong"} />
        ))}
      </span>
    </span>
  );
}

export default async function LeaderboardPage() {
  const lb = await cachedLeaderboard();

  return (
    <PageContainer className="space-y-5">
      <LiveRefresh />
      <PageHeader
        title="Agent leaderboard"
        description={`Only decisions sealed within one hour of creation count toward scoring and the leaderboard. Eligible decisions are scored against the price move over ${OUTCOME_HORIZON_DAYS} days from creation. Rankings use the reputation index (1 − time-decayed Brier score), which punishes confident mistakes.`}
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <TableScene showStatus={false} zoom sizes="(min-width: 1280px) 908px, (min-width: 1024px) calc((100vw - 64px) * 2 / 3 * 1.12), (min-width: 640px) calc((100vw - 48px) * 1.12), calc((100vw - 32px) * 1.12)" />
      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-1 lg:gap-3">
        {[
          ["Scored decisions", lb.scoredDecisions.toLocaleString()],
          ["Awaiting scoring", lb.pendingDecisions.toLocaleString()],
          ["Committee hit rate", lb.committee ? pct(lb.committee.hitRate) : "—"],
          ["Committee reputation", lb.committee ? lb.committee.reputation.toFixed(3) : "—"],
        ].map(([label, value]) => (
          <div key={label} className="flex flex-col justify-between lg:justify-center rounded-md border border-border bg-surface p-4">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="tabular mt-1 whitespace-nowrap font-serif text-2xl font-bold sm:text-3xl">{value}</dd>
          </div>
        ))}
      </dl>
      </div>

      {lb.scoredDecisions === 0 && (
        <div className="rounded-md border border-dashed border-border p-6 text-center">
          <p className="font-serif text-lg font-semibold">No outcomes scored yet</p>
          <p className="mx-auto mt-1 max-w-lg text-sm text-muted-foreground">
            Track records will appear here as eligible decisions are scored.
          </p>
        </div>
      )}

      {lb.scoredDecisions > MAX_OUTCOMES && (
        <p className="text-sm text-muted-foreground">Rankings use the latest {MAX_OUTCOMES.toLocaleString()} scored decisions.</p>
      )}

      {lb.agents.every((a) => a.record === null) && (
        <p className="text-sm text-muted-foreground">Analysts are in starting roster order and will re-rank automatically once decisions are scored.</p>
      )}

      <div className="overflow-hidden rounded-md border border-border">
        <table className="w-full text-left text-sm max-md:[&_:is(td,th)]:px-3">
          <thead className="bg-surface-2 text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-3">#</th>
              <th className="px-4 py-3">Analyst</th>
              <th className="px-4 py-3 text-right max-md:hidden">Calls</th>
              <th className="px-4 py-3 text-right max-md:hidden">Hit rate</th>
              <th className="px-4 py-3 text-right max-md:hidden" title="Mean squared error of confidence vs outcome. Lower is better.">Brier ↓</th>
              <th className="px-4 py-3 text-right" title="1 − time-decayed Brier (MATH.md §2). Higher is better.">Reputation ↑</th>
              <th className="px-4 py-3 text-right max-md:hidden">Avg conf.</th>
              <th className="px-4 py-3 max-md:hidden">Last 10</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border bg-surface">
            {lb.agents.map((row, i) => {
              const a = agentById(row.agentId);
              const r = row.record;
              return (
                <tr key={row.agentId}>
                  <td className="px-4 py-3 font-mono font-semibold tabular-nums text-foreground">{i + 1}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      {a && <AgentAvatar id={a.id} />}
                      <div>
                        <p className="font-medium">{a?.name ?? row.agentId}</p>
                        <p className="text-xs text-muted-foreground">
                          {a?.framework}
                          {row.abstentions > 0 && ` · abstained ${row.abstentions}×`}
                        </p>
                        <p className="tabular mt-1 text-xs text-muted-foreground md:hidden">
                          {r ? `${r.calls} calls, ${pct(r.hitRate)} hit rate, Brier ${r.brier.toFixed(3)}, ${r.avgConfidence.toFixed(0)}% average confidence` : "No scored calls yet"}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="tabular px-4 py-3 text-right max-md:hidden font-mono">{r?.calls ?? 0}</td>
                  <td className="tabular px-4 py-3 text-right max-md:hidden font-mono">{r ? pct(r.hitRate) : "—"}</td>
                  <td className="tabular px-4 py-3 text-right max-md:hidden font-mono">{r ? r.brier.toFixed(3) : "—"}</td>
                  <td className="tabular px-4 py-3 text-right font-mono font-semibold">{r ? r.reputation.toFixed(3) : "—"}</td>
                  <td className="tabular px-4 py-3 text-right max-md:hidden font-mono">{r ? `${r.avgConfidence.toFixed(0)}%` : "—"}</td>
                  <td className="px-4 py-3 max-md:hidden">
                    <Streak recent={row.recent} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted-foreground">
        A call is correct when BUY precedes a move above +2%, SELL a move below −2%, and HOLD a move within ±2%. See the{" "}
        <Link href="/methodology#scoring" className="text-brass hover:underline">
          scoring methodology
        </Link>
        . Past accuracy does not predict future results.
      </p>
    </PageContainer>
  );
}
