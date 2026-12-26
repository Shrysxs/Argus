import { isCallCorrect, summarizeTrackRecord, type ScoredCall, type TrackRecord } from "@argus/consensus";
import type { VoteDirection } from "@argus/shared-types";
import { AGENT_ROSTER } from "@/lib/agents";
import { db } from "@/lib/db";
import { outcomeEligible } from "@/lib/outcomes";

const DAY_MS = 86_400_000;
/** Bound the in-memory aggregation; move to an indexer/materialized view at scale (AGENTS.md §8). */
export const MAX_OUTCOMES = 5000;

export interface LeaderboardRow {
  agentId: string;
  record: TrackRecord | null;
  abstentions: number;
  recent: boolean[];
}

export interface Leaderboard {
  agents: LeaderboardRow[];
  committee: TrackRecord | null;
  scoredDecisions: number;
  pendingDecisions: number;
}

export function rankLeaderboardRows(rows: readonly LeaderboardRow[]): LeaderboardRow[] {
  const byId = new Map(rows.map((row) => [row.agentId, row]));
  for (const { id } of AGENT_ROSTER) {
    if (!byId.has(id)) byId.set(id, { agentId: id, record: null, abstentions: 0, recent: [] });
  }

  const rosterOrder = new Map(AGENT_ROSTER.map(({ id }, index) => [id, index]));
  return [...byId.values()].sort((a, b) =>
    (b.record?.reputation ?? -1) - (a.record?.reputation ?? -1) ||
    (rosterOrder.get(a.agentId) ?? AGENT_ROSTER.length) - (rosterOrder.get(b.agentId) ?? AGENT_ROSTER.length) ||
    a.agentId.localeCompare(b.agentId),
  );
}

export async function getLeaderboard(now = Date.now(), maxOutcomes = MAX_OUTCOMES): Promise<Leaderboard> {
  const [counts] = await db.$queryRaw<[{ scored: bigint; pending: bigint; latest: string[] }]>`
    SELECT COUNT(o.analyze_result_id) AS scored,
           COUNT(*) FILTER (WHERE o.analyze_result_id IS NULL) AS pending,
           ARRAY(
             SELECT a.id
             FROM decision_outcomes o
             JOIN analyze_results a ON a.id = o.analyze_result_id
             WHERE ${outcomeEligible}
             ORDER BY o.scored_at DESC, o.analyze_result_id DESC
             LIMIT ${maxOutcomes}
           ) AS latest
    FROM analyze_results a
    LEFT JOIN decision_outcomes o ON o.analyze_result_id = a.id
    WHERE ${outcomeEligible}
  `;
  const outcomes = await db.decisionOutcome.findMany({
    where: { analyzeResultId: { in: counts.latest } },
    orderBy: [{ scoredAt: "desc" }, { analyzeResultId: "desc" }],
    select: {
      returnPct: true,
      flatBandPct: true,
      correct: true,
      analyzeResult: {
        select: {
          createdAt: true,
          confidence: true,
          agentVotes: { select: { agentId: true, status: true, vote: true, confidence: true } },
        },
      },
    },
  });

  const perAgent = new Map<string, { calls: ScoredCall[]; abstentions: number }>();
  const committee: ScoredCall[] = [];

  for (const o of outcomes) {
    const ageInDays = Math.max(0, (now - o.analyzeResult.createdAt.getTime()) / DAY_MS);
    committee.push({ confidence: o.analyzeResult.confidence, correct: o.correct, ageInDays });
    for (const v of o.analyzeResult.agentVotes) {
      const entry = perAgent.get(v.agentId) ?? { calls: [], abstentions: 0 };
      if (v.status === "ok" && v.vote && v.confidence !== null) {
        entry.calls.push({
          confidence: v.confidence,
          correct: isCallCorrect(v.vote as VoteDirection, o.returnPct, o.flatBandPct),
          ageInDays,
        });
      } else if (v.status === "abstained") {
        entry.abstentions++;
      }
      perAgent.set(v.agentId, entry);
    }
  }

  const agents: LeaderboardRow[] = [...perAgent.entries()].map(([agentId, e]) => ({
    agentId,
    record: summarizeTrackRecord(e.calls),
    abstentions: e.abstentions,
    recent: e.calls.slice(0, 10).map((c) => c.correct),
  }));
  return {
    agents: rankLeaderboardRows(agents),
    committee: summarizeTrackRecord(committee),
    scoredDecisions: Number(counts.scored),
    pendingDecisions: Number(counts.pending),
  };
}
