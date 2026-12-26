import { fetchPriceAt } from "@argus/data-layer";
import { DEFAULT_FLAT_BAND_PCT, percentReturn, realizedDirection } from "@argus/consensus";
import type { VoteDirection } from "@argus/shared-types";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";

export const OUTCOME_HORIZON_DAYS = Number(process.env.OUTCOME_HORIZON_DAYS) || 7;
export const SEAL_WINDOW_MS = 60 * 60 * 1000;
const DAY_MS = 86_400_000;

export const outcomeEligible = Prisma.sql`
  a.sealed AND a.recommendation <> 'NONE'
  AND a.sealed_at BETWEEN a.created_at AND a.created_at + ${SEAL_WINDOW_MS} * INTERVAL '1 millisecond'
`;

function entryPriceFromSnapshot(snapshot: { canonical: string | null; data: unknown }): number | null {
  const data = (snapshot.canonical ? JSON.parse(snapshot.canonical) : snapshot.data) as { price?: { priceUsd?: unknown } } | null;
  const p = data?.price?.priceUsd;
  return typeof p === "number" && p > 0 ? p : null;
}

export interface ScoreRunResult {
  scored: { id: string; asset: string; correct: boolean; returnPct: number }[];
  failed: { id: string; asset: string; error: string }[];
  remaining: number;
}

/**
 * Score sealed decisions whose horizon has passed. Idempotent: a decision is
 * scored at most once (outcome row keyed by decision id).
 */
export async function scorePendingOutcomes({
  now = Date.now(),
  limit = 25,
  horizonDays = OUTCOME_HORIZON_DAYS,
  bandPct = DEFAULT_FLAT_BAND_PCT,
  timeBudgetMs = 200_000,
  priceAt,
}: {
  now?: number;
  limit?: number;
  horizonDays?: number;
  bandPct?: number;
  timeBudgetMs?: number;
  priceAt?: typeof fetchPriceAt;
} = {}): Promise<ScoreRunResult> {
  const deadline = performance.now() + timeBudgetMs;
  const signal = AbortSignal.timeout(timeBudgetMs);
  const lookup = priceAt ?? ((asset: string, at: number) =>
    fetchPriceAt(asset, at, (input, init) => fetch(input, { ...init, signal })));
  const due = Prisma.sql`${outcomeEligible}
    AND a.created_at <= ${new Date(now - horizonDays * DAY_MS)}
    AND NOT EXISTS (SELECT 1 FROM decision_outcomes o WHERE o.analyze_result_id = a.id)
  `;
  const result: ScoreRunResult = { scored: [], failed: [], remaining: 0 };
  let cursor: { createdAt: Date; id: string } | undefined;

  scan: while (performance.now() < deadline) {
    const pending = await db.$queryRaw<{
      id: string; asset: string; recommendation: string; createdAt: Date; canonical: string | null; data: unknown;
    }[]>`
      SELECT a.id, a.asset, a.recommendation, a.created_at AS "createdAt", s.canonical_json AS canonical, s.data
      FROM analyze_results a
      LEFT JOIN market_snapshots s ON s.id = a.snapshot_id
      WHERE ${due}
        ${cursor ? Prisma.sql`AND (a.created_at, a.id) > (${cursor.createdAt}, ${cursor.id})` : Prisma.empty}
      ORDER BY a.created_at, a.id
      LIMIT ${limit}
    `;

    for (const d of pending) {
      if (performance.now() >= deadline) break scan;
      cursor = d;
      try {
        const decidedAt = d.createdAt.getTime();
        const entryPrice = entryPriceFromSnapshot(d) ?? (await lookup(d.asset, decidedAt)).priceUsd;
        const exit = await lookup(d.asset, decidedAt + horizonDays * DAY_MS);
        const returnPct = percentReturn(entryPrice, exit.priceUsd);
        const realized = realizedDirection(returnPct, bandPct);
        const correct = realized === (d.recommendation as VoteDirection);

        await db.decisionOutcome.create({
          data: {
            analyzeResultId: d.id,
            horizonDays,
            flatBandPct: bandPct,
            entryPrice,
            exitPrice: exit.priceUsd,
            exitPriceAt: new Date(exit.timestamp),
            returnPct,
            realizedDirection: realized,
            correct,
            source: exit.source,
          },
        });
        result.scored.push({ id: d.id, asset: d.asset, correct, returnPct });
      } catch (err) {
        result.failed.push({ id: d.id, asset: d.asset, error: err instanceof Error ? err.message : String(err) });
      }
    }
    if (pending.length < limit || pending.length === 0) break;
  }

  const [count] = await db.$queryRaw<[{ remaining: bigint }]>`
    SELECT COUNT(*) AS remaining FROM analyze_results a WHERE ${due}
  `;
  result.remaining = Number(count.remaining);
  return result;
}
