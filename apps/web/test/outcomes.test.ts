import { test, describe, before } from "node:test";
import assert from "node:assert/strict";
import { db } from "../lib/db";
import { scorePendingOutcomes, SEAL_WINDOW_MS } from "../lib/outcomes";
import { getLeaderboard } from "../lib/leaderboard";
import { GET as cronHandler } from "../app/api/cron/score-outcomes/route";

const DAY = 86_400_000;
const priceAt = async () => ({ priceUsd: 110, timestamp: Date.now() - 3 * DAY, source: "test" });

describe("outcome scoring & leaderboard", () => {
  let userId: string;
  let otherPending = 0;
  const ids: Record<string, string> = {};

  before(async () => {
    await db.user.deleteMany({ where: { email: "outcomes@argus.test" } });
    // Other test files leave sealed rows in the shared database.
    otherPending = (await getLeaderboard()).pendingDecisions;
    await db.decisionOutcome.deleteMany({});
    userId = (await db.user.create({ data: { email: "outcomes@argus.test", passwordHash: "x" } })).id;
    const mk = async (key: string, recommendation: string, ageDays: number, sealDelay: number | null = 0) => {
      const createdAt = new Date(Date.now() - ageDays * DAY);
      const snap = await db.marketSnapshot.create({
        data: {
          id: crypto.randomUUID(),
          asset: "ETH",
          hash: "ab".repeat(32),
          data: {},
          canonical: JSON.stringify({ price: { priceUsd: 100 } }),
          sources: [],
          capturedAt: new Date(),
        },
      });
      const row = await db.analyzeResult.create({
        data: {
          userId,
          asset: "ETH",
          recommendation,
          confidence: 70,
          breakdown: {},
          dataSnapshotHash: "ab".repeat(32),
          promptVersionHash: "cd".repeat(32),
          sealed: sealDelay !== null,
          sealedAt: sealDelay === null ? null : new Date(createdAt.getTime() + sealDelay),
          txHash: sealDelay === null ? null : `0x${key.padEnd(64, "0")}`,
          snapshotId: snap.id,
          createdAt,
          agentVotes: {
            create: [
              { agentId: "momentum-trader", status: "ok", vote: "BUY", confidence: 80, dataPointsCited: [] },
              { agentId: "risk-guardian", status: "ok", vote: "SELL", confidence: 90, dataPointsCited: [] },
              { agentId: "onchain-sleuth", status: "abstained", dataPointsCited: [] },
            ],
          },
        },
      });
      ids[key] = row.id;
    };
    await mk("a", "BUY", 10, SEAL_WINDOW_MS);
    await mk("b", "BUY", 3); // horizon not reached
    await mk("c", "SELL", 9, null); // unsealed: never scored
    await mk("d", "BUY", 11, SEAL_WINDOW_MS + 1);
    await mk("e", "BUY", 11, 2 * DAY);
  });

  test("scores only sealed decisions past the horizon, once", async () => {
    const r1 = await scorePendingOutcomes({ priceAt });
    assert.deepEqual(r1.scored.map((s) => s.id), [ids.a]);
    assert.equal(r1.scored[0]!.correct, true);
    assert.ok(Math.abs(r1.scored[0]!.returnPct - 10) < 1e-9);
    const r2 = await scorePendingOutcomes({ priceAt });
    assert.equal(r2.scored.length, 0);
    assert.equal(r2.remaining, 0);
  });

  test("price failures are reported, not swallowed", async () => {
    const createdAt = new Date(Date.now() - 8 * DAY);
    await db.analyzeResult.update({ where: { id: ids.b }, data: { asset: "FAIL", createdAt, sealedAt: createdAt } });
    const r = await scorePendingOutcomes({ priceAt: async () => { throw new Error("rate limited"); } });
    assert.equal(r.failed.length, 1);
    assert.match(r.failed[0]!.error, /rate limited/);
    assert.equal(r.remaining, 1);
  });

  test("leaderboard grades each agent's own vote and counts abstentions", async () => {
    const scored = await db.decisionOutcome.findUniqueOrThrow({ where: { analyzeResultId: ids.a } });
    await db.decisionOutcome.create({
      data: { ...scored, analyzeResultId: ids.d!, scoredAt: new Date(scored.scoredAt.getTime() + 1), correct: false },
    });
    const lb = await getLeaderboard();
    const mom = lb.agents.find((a) => a.agentId === "momentum-trader")!;
    const risk = lb.agents.find((a) => a.agentId === "risk-guardian")!;
    assert.equal(mom.record!.hits, 1); // BUY on +10%
    assert.equal(risk.record!.hits, 0); // SELL on +10%
    assert.ok(mom.record!.reputation > risk.record!.reputation);
    assert.equal(lb.agents.find((a) => a.agentId === "onchain-sleuth")!.abstentions, 1);
    assert.equal(lb.scoredDecisions, 1);
    assert.equal(lb.pendingDecisions, otherPending + 1);
  });

  test("scores later rows past a full page of pricing failures", async () => {
    const source = await db.analyzeResult.findUniqueOrThrow({ where: { id: ids.a } });
    const createdAt = new Date(Date.now() - 9 * DAY);
    const { id: _id, txHash: _hash, ...analysis } = source;
    const first = await db.analyzeResult.create({ data: { ...analysis, breakdown: {}, asset: "FAIL", txHash: null, createdAt, sealedAt: createdAt } });
    const second = await db.analyzeResult.create({ data: { ...analysis, breakdown: {}, asset: "FAIL", txHash: null, createdAt, sealedAt: createdAt } });
    const good = await db.analyzeResult.create({ data: { ...analysis, breakdown: {}, txHash: null, createdAt: new Date(createdAt.getTime() + 1), sealedAt: new Date(createdAt.getTime() + 1) } });

    const run = await scorePendingOutcomes({
      limit: 1,
      priceAt: async (asset) => {
        if (asset === "FAIL") throw new Error("unpriceable");
        return priceAt();
      },
    });
    assert.deepEqual(run.scored.map(({ id }) => id), [good.id]);
    assert.deepEqual(run.failed.map(({ id }) => id).sort(), [first.id, second.id, ids.b].sort());
    assert.equal(run.remaining, 3);
  });

  test("budget exhaustion leaves an accurate remaining count", async () => {
    const run = await scorePendingOutcomes({ timeBudgetMs: 0, priceAt: async () => assert.fail("pricing ran after the deadline") });
    assert.deepEqual(run.scored, []);
    assert.deepEqual(run.failed, []);
    assert.equal(run.remaining, 3);
  });

  test("leaderboard reports the eligible total and ranks only the latest outcomes", async () => {
    const limit = 5;
    const source = await db.analyzeResult.findUniqueOrThrow({ where: { id: ids.a } });
    const { id: _id, txHash: _hash, ...analysis } = source;
    const createdAt = new Date(Date.now() - 10 * DAY);
    const rows = Array.from({ length: limit }, () => ({
      ...analysis, id: crypto.randomUUID(), breakdown: {}, txHash: null, createdAt, sealedAt: createdAt,
    }));
    await db.analyzeResult.createMany({ data: rows });
    const scored = await db.decisionOutcome.findUniqueOrThrow({ where: { analyzeResultId: ids.a } });
    await db.decisionOutcome.createMany({
      data: rows.map(({ id }, i) => ({
        ...scored,
        analyzeResultId: id,
        scoredAt: new Date(scored.scoredAt.getTime() - limit + i),
        correct: i >= 2,
      })),
    });

    const lb = await getLeaderboard(Date.now(), limit);
    assert.equal(lb.scoredDecisions, limit + 2);
    assert.equal(lb.committee?.calls, limit);
    assert.equal(lb.committee?.hits, limit);
    assert.equal(lb.pendingDecisions, otherPending + 3);
  });

  test("cron endpoint requires the bearer secret", async () => {
    process.env.CRON_SECRET = "s3cret";
    assert.equal((await cronHandler(new Request("http://x/api/cron/score-outcomes"))).status, 401);
    assert.equal((await cronHandler(new Request("http://x", { headers: { authorization: "Bearer nope" } }))).status, 401);
    delete process.env.CRON_SECRET;
    assert.equal((await cronHandler(new Request("http://x", { headers: { authorization: "Bearer " } }))).status, 401);
  });
});
