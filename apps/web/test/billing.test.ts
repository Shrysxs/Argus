import { test, describe, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { AgentRunResult } from "@argus/shared-types";
import { db } from "../lib/db";
import { createSession } from "../lib/auth/session";
import { chargeCredits, grantCredits, InsufficientCreditsError, listTransactions, refundStaleCharges } from "../lib/billing";
import { runPaidAnalysis } from "../lib/analysis/paid";
import { runAnalysis } from "../lib/analysis/run-analysis";
import { GET as cronHandler } from "../app/api/cron/score-outcomes/route";
import { GET as balanceHandler } from "../app/api/billing/balance/route";
import { POST as topupHandler } from "../app/api/billing/topup/route";
import { POST as signupHandler } from "../app/api/auth/signup/route";

const withCookie = (url: string, session: string, init: RequestInit = {}) =>
  new Request(url, { ...init, headers: { ...(init.headers ?? {}), cookie: `argus_session=${session}`, "content-type": "application/json" } });

async function balance(id: string) {
  return (await db.user.findUniqueOrThrow({ where: { id } })).creditsCents;
}

const okResults = (n: number): AgentRunResult[] =>
  ["value-hunter", "momentum-trader", "macro-analyst", "onchain-sleuth", "risk-guardian"].map((agentId, i) =>
    i < n
      ? { agentId, status: "ok", vote: { agentId, vote: "BUY", confidence: 70, reasoning: "r", dataPointsCited: ["x"], promptVersion: "v", modelUsed: "m" }, attempts: [] }
      : { agentId, status: "failed", vote: null, error: "e", attempts: [] },
  );

const snap = () => ({ snapshotId: crypto.randomUUID(), asset: "BTC", timestamp: Date.now(), hash: "ef".repeat(32), data: { price: { priceUsd: 1 } }, sources: [] });

describe("credits & ledger", () => {
  let userId: string;
  let adminId: string;
  let session: string;
  let adminSession: string;

  before(async () => {
    await db.user.deleteMany({ where: { email: { in: ["billing_user@argus.test", "billing_admin@argus.test", "billing_signup@argus.test"] } } });
    userId = (await db.user.create({ data: { email: "billing_user@argus.test", passwordHash: "x" } })).id;
    adminId = (await db.user.create({ data: { email: "billing_admin@argus.test", passwordHash: "x", isAdmin: true } })).id;
    session = await createSession(userId);
    adminSession = await createSession(adminId);
  });

  beforeEach(async () => {
    await db.user.update({ where: { id: userId }, data: { creditsCents: 2500 } });
  });

  async function pendingCharge(id = userId, stale = true) {
    const snapshotId = crypto.randomUUID();
    const reference = `pending:${snapshotId}`;
    await chargeCredits(id, 100, "analysis", reference);
    const charge = await db.creditTransaction.findFirstOrThrow({ where: { userId: id, reference } });
    if (stale) {
      await db.creditTransaction.update({
        where: { id: charge.id },
        data: { createdAt: new Date(Date.now() - 11 * 60_000) },
      });
    }
    return { id: charge.id, reference, snapshotId };
  }

  test("signup grants $25 and writes a matching ledger entry", async () => {
    const res = await signupHandler(
      new Request("http://x/api/auth/signup", { method: "POST", headers: { "x-forwarded-for": "10.9.9.9" }, body: JSON.stringify({ email: "billing_signup@argus.test", password: "Password123" }) }),
    );
    assert.equal(res.status, 201);
    const u = await db.user.findUniqueOrThrow({ where: { email: "billing_signup@argus.test" } });
    assert.equal(u.creditsCents, 2500);
    const [t] = await listTransactions(u.id);
    assert.equal(t!.kind, "signup_grant");
    assert.equal(t!.balanceAfterCents, 2500);
  });

  test("charge debits exactly and records balance after", async () => {
    const r = await chargeCredits(userId, 137, "analysis", "ref-1");
    assert.equal(r.balanceCents, 2363);
    assert.equal(await balance(userId), 2363);
    const [t] = await listTransactions(userId, 1);
    assert.equal(t!.amountCents, -137);
    assert.equal(t!.balanceAfterCents, 2363);
  });

  test("insufficient balance throws and changes nothing", async () => {
    await assert.rejects(() => chargeCredits(userId, 2501, "analysis"), InsufficientCreditsError);
    assert.equal(await balance(userId), 2500);
  });

  test("concurrent charges can never overdraw", async () => {
    await db.user.update({ where: { id: userId }, data: { creditsCents: 300 } });
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => chargeCredits(userId, 100, "analysis")));
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 3);
    assert.equal(await balance(userId), 0);
  });

  test("paid analysis charges once, and refunds when no analyst responds", async () => {
    const ok = await runPaidAnalysis({ userId, asset: "BTC", costCents: 100, deps: { fetchSnapshot: async () => snap(), runSyndicateDetailed: async () => okResults(4) } });
    assert.equal(ok.chargedCents, 100);
    assert.equal(await balance(userId), 2400);
    const [charge] = await listTransactions(userId, 1);
    assert.equal(charge!.reference, ok.id);

    const none = await runPaidAnalysis({ userId, asset: "BTC", costCents: 100, deps: { fetchSnapshot: async () => snap(), runSyndicateDetailed: async () => okResults(0) } });
    assert.equal(none.chargedCents, 0);
    assert.equal(await balance(userId), 2400);
  });

  test("paid analysis refunds when the run throws", async () => {
    await assert.rejects(() =>
      runPaidAnalysis({ userId, asset: "BTC", costCents: 100, deps: { fetchSnapshot: async () => { throw new Error("down"); } } }),
    );
    assert.equal(await balance(userId), 2500);
    const [refund] = await listTransactions(userId, 1);
    assert.equal(refund!.kind, "refund");
    assert.match(refund!.reference ?? "", /^pending:refunded:/);
  });

  test("concurrent sweeps refund a stale charge once and leave fresh and settled charges alone", async () => {
    const stale = await pendingCharge();
    const fresh = await pendingCharge(userId, false);
    const settled = await pendingCharge();
    await db.creditTransaction.update({ where: { id: settled.id }, data: { reference: "settled-result" } });

    const counts = await Promise.all([refundStaleCharges(userId), refundStaleCharges(userId)]);
    assert.deepEqual(counts.sort(), [0, 1]);
    assert.equal(await refundStaleCharges(userId), 0);
    assert.equal(await balance(userId), 2300);
    const ledger = await listTransactions(userId);
    const marker = `pending:refunded:${stale.snapshotId}`;
    assert.equal(ledger.find((row) => row.id === stale.id)?.reference, marker);
    assert.equal(ledger.filter((row) => row.kind === "refund" && row.reference === marker).length, 1);
    assert.equal(ledger.find((row) => row.id === fresh.id)?.reference, fresh.reference);
    assert.equal(ledger.find((row) => row.id === settled.id)?.reference, "settled-result");
    await db.creditTransaction.delete({ where: { id: fresh.id } });
  });

  test("the sweep settles a stored result when its charge is still pending", async () => {
    const pending = await pendingCharge();
    const result = await runAnalysis({
      userId,
      asset: "BTC",
      deps: { fetchSnapshot: async () => ({ ...snap(), snapshotId: pending.snapshotId }), runSyndicateDetailed: async () => okResults(4) },
    });

    assert.equal(await refundStaleCharges(userId), 0);
    assert.equal(await balance(userId), 2400);
    const charge = await db.creditTransaction.findUniqueOrThrow({ where: { id: pending.id } });
    assert.equal(charge.reference, result.id);
  });

  test("the sweep recognizes refunds written before charges were marked", async () => {
    const pending = await pendingCharge();
    await grantCredits(userId, 100, "refund", pending.reference);

    assert.equal(await refundStaleCharges(userId), 0);
    assert.equal(await balance(userId), 2500);
    const charge = await db.creditTransaction.findUniqueOrThrow({ where: { id: pending.id } });
    assert.match(charge.reference ?? "", /^pending:refunded:/);
  });

  test("a new paid run recovers only the current user's stale charges before debiting", async () => {
    await pendingCharge(adminId);
    await db.user.update({ where: { id: userId }, data: { creditsCents: 100 } });
    await pendingCharge();
    assert.equal(await balance(userId), 0);
    const adminBalance = await balance(adminId);

    const result = await runPaidAnalysis({
      userId, asset: "BTC", costCents: 100,
      deps: { fetchSnapshot: async () => snap(), runSyndicateDetailed: async () => okResults(4) },
    });
    assert.equal(result.chargedCents, 100);
    assert.equal(await balance(userId), 0);
    assert.equal(await balance(adminId), adminBalance);
    assert.equal(await refundStaleCharges(adminId), 1);
  });

  test("a run reports zero charged when the sweep claimed its charge before settlement", async () => {
    const result = await runPaidAnalysis({
      userId, asset: "BTC", costCents: 100,
      deps: {
        fetchSnapshot: async () => {
          await db.creditTransaction.updateMany({
            where: { userId, kind: "analysis", reference: { startsWith: "pending:", not: { startsWith: "pending:refunded:" } } },
            data: { createdAt: new Date(Date.now() - 11 * 60_000) },
          });
          assert.equal(await refundStaleCharges(userId), 1);
          return snap();
        },
        runSyndicateDetailed: async () => okResults(4),
      },
    });
    assert.equal(result.chargedCents, 0);
    assert.equal(await balance(userId), 2500);
  });

  test("the cron response reports stale charges refunded", async (t) => {
    await pendingCharge();
    const savedSecret = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "billing-test-secret";
    t.after(() => {
      if (savedSecret === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = savedSecret;
    });
    t.mock.method(globalThis, "fetch", async () => new Response("", { status: 503 }));
    const res = await cronHandler(new Request("http://x/api/cron/score-outcomes", {
      headers: { authorization: "Bearer billing-test-secret" },
    }));
    assert.equal(res.status, 200);
    assert.ok((await res.json()).refunded >= 1);
    assert.equal(await balance(userId), 2500);
  });

  test("balance endpoint reports USD and recent ledger entries", async () => {
    const res = await balanceHandler(withCookie("http://x/api/billing/balance", session));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.creditsUsd, 25);
    assert.ok(Array.isArray(body.transactions));
  });

  test("top-up is admin-only, validated, and ledgered", async () => {
    const forbidden = await topupHandler(withCookie("http://x/api/billing/topup", session, { method: "POST", body: JSON.stringify({ amountUsd: 10 }) }));
    assert.equal(forbidden.status, 403);

    const bad = await topupHandler(withCookie("http://x", adminSession, { method: "POST", body: JSON.stringify({ amountUsd: -5, targetUserId: userId }) }));
    assert.equal(bad.status, 400);

    const missing = await topupHandler(withCookie("http://x", adminSession, { method: "POST", body: JSON.stringify({ amountUsd: 5, targetUserId: "nope" }) }));
    assert.equal(missing.status, 404);

    const ok = await topupHandler(withCookie("http://x", adminSession, { method: "POST", body: JSON.stringify({ amountUsd: 15, targetUserId: userId }) }));
    assert.equal(ok.status, 200);
    assert.equal(await balance(userId), 4000);
    const [t] = await listTransactions(userId, 1);
    assert.equal(t!.kind, "admin_grant");
    assert.equal(t!.reference, adminId);
  });

  test("top-up rejects invalid JSON and string amounts without granting credits", async () => {
    const adminBalance = await balance(adminId);
    const invalidJson = await topupHandler(withCookie("http://x", adminSession, { method: "POST", body: "{" }));
    assert.equal(invalidJson.status, 400);
    assert.equal(await balance(adminId), adminBalance);

    const stringAmount = await topupHandler(withCookie("http://x", adminSession, { method: "POST", body: JSON.stringify({ amountUsd: "5", targetUserId: userId }) }));
    assert.equal(stringAmount.status, 400);
    assert.equal(await balance(userId), 2500);
  });

  test("grant rejects non-positive amounts", async () => {
    await assert.rejects(() => grantCredits(userId, 0, "admin_grant"));
  });
});
