import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { DecisionPayload, VerifiedDecision } from "@argus/shared-types";
import { MonadChainAdapter, TransactionRevertedError } from "@argus/chain-adapters";
import { POST as recordHandler } from "../app/api/record/route";
import { db } from "../lib/db";
import { createSession } from "../lib/auth/session";
import { setChainAdapterForTests } from "../lib/chain";
import { resetRateLimit } from "../lib/auth/rate-limit";
import { buildSealPayload } from "../lib/analysis/seal-payload";

const TX = `0x${"e5".repeat(32)}`;
const TX2 = `0x${"f6".repeat(32)}`;

class FakeAdapter extends MonadChainAdapter {
  recorded: DecisionPayload[] = [];
  verifyResult: "ok" | "mismatch" | "missing" | "reverted" = "ok";
  recordError?: Error;
  constructor(private configured = true) {
    super({ signerPrivateKey: "" });
  }
  override get signerConfigured() {
    return this.configured;
  }
  override async recordDecision(p: DecisionPayload, onSubmitted?: (hash: string) => Promise<void>) {
    this.recorded.push(p);
    await onSubmitted?.(TX);
    if (this.recordError) throw this.recordError;
    return { txHash: TX };
  }
  override async verifyDecision(txHash: string, _p: DecisionPayload): Promise<VerifiedDecision> {
    if (this.verifyResult === "mismatch") throw new Error("Transaction does not contain a DecisionRecorded event matching this analysis");
    if (this.verifyResult === "missing") throw new Error("Transaction not found or not yet mined");
    if (this.verifyResult === "reverted") throw new TransactionRevertedError(txHash);
    return { txHash, sender: "0x00000000000000000000000000000000000000aa", blockNumber: "7" };
  }
}

function req(body: unknown, session?: string) {
  return new Request("http://localhost/api/record", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(session ? { cookie: `argus_session=${session}` } : {}) },
    body: JSON.stringify(body),
  });
}

describe("POST /api/record", () => {
  let userId: string;
  let otherUserId: string;
  let session: string;
  let adapter: FakeAdapter;

  async function makeAnalysis(overrides: Record<string, unknown> = {}, owner = userId) {
    return db.analyzeResult.create({
      data: {
        userId: owner,
        asset: "BTC",
        status: "complete",
        recommendation: "BUY",
        confidence: 71.25,
        breakdown: { BUY: 285, SELL: 0, HOLD: 115 },
        responsiveCount: 5,
        dataSnapshotHash: "11".repeat(32),
        promptVersionHash: "22".repeat(32),
        reasoningHash: "33".repeat(32),
        ...overrides,
      },
    });
  }

  before(async () => {
    await db.user.deleteMany({ where: { email: { in: ["record_a@argus.test", "record_b@argus.test"] } } });
    userId = (await db.user.create({ data: { email: "record_a@argus.test", passwordHash: "x" } })).id;
    otherUserId = (await db.user.create({ data: { email: "record_b@argus.test", passwordHash: "x" } })).id;
    session = await createSession(userId);
  });

  beforeEach(async () => {
    await db.analyzeResult.deleteMany({ where: { userId: { in: [userId, otherUserId] } } });
    adapter = new FakeAdapter();
    setChainAdapterForTests(adapter);
    await resetRateLimit(`record:${userId}`);
  });

  after(() => setChainAdapterForTests(null));

  test("401 when unauthenticated", async () => {
    const res = await recordHandler(req({ id: "x" }));
    assert.equal(res.status, 401);
  });

  test("backend seal uses the stored row, ignoring tampered client fields", async () => {
    const row = await makeAnalysis();
    const res = await recordHandler(
      req({ id: row.id, consensus: { recommendation: "SELL", confidence: 99 }, dataSnapshotHash: "ff".repeat(32) }, session),
    );
    assert.equal(res.status, 200);
    assert.equal(adapter.recorded.length, 1);
    assert.deepEqual(adapter.recorded[0], buildSealPayload(row));
    assert.equal(adapter.recorded[0]!.consensus.recommendation, "BUY");

    const after = await db.analyzeResult.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(after.sealed, true);
    assert.equal(after.sealedBy, "backend");
    assert.equal(after.txHash, TX);
  });

  test("client tx hash is verified on-chain before sealing", async () => {
    const row = await makeAnalysis();
    adapter.verifyResult = "mismatch";
    const bad = await recordHandler(req({ id: row.id, txHash: TX2 }, session));
    assert.equal(bad.status, 422);
    assert.equal((await db.analyzeResult.findUniqueOrThrow({ where: { id: row.id } })).sealed, false);

    adapter.verifyResult = "ok";
    const good = await recordHandler(req({ id: row.id, txHash: TX2 }, session));
    assert.equal(good.status, 200);
    const sealed = await db.analyzeResult.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(sealed.sealedBy, "client");
    assert.equal(sealed.signerAddress, "0x00000000000000000000000000000000000000aa");
  });

  test("a tx hash cannot be reused for a second analysis", async () => {
    const a = await makeAnalysis();
    const b = await makeAnalysis();
    assert.equal((await recordHandler(req({ id: a.id, txHash: TX2 }, session))).status, 200);
    assert.equal((await recordHandler(req({ id: b.id, txHash: TX2 }, session))).status, 409);
  });

  test("cannot seal twice, another user's analysis, or a no-quorum analysis", async () => {
    const row = await makeAnalysis();
    assert.equal((await recordHandler(req({ id: row.id }, session))).status, 200);
    assert.equal((await recordHandler(req({ id: row.id }, session))).status, 409);

    const foreign = await makeAnalysis({}, otherUserId);
    assert.equal((await recordHandler(req({ id: foreign.id }, session))).status, 404);

    const noQuorum = await makeAnalysis({ status: "no_quorum", recommendation: "NONE", confidence: 0 });
    assert.equal((await recordHandler(req({ id: noQuorum.id }, session))).status, 422);
  });

  test("rejects malformed tx hashes and missing ids", async () => {
    const row = await makeAnalysis();
    assert.equal((await recordHandler(req({ id: row.id, txHash: "0x1234" }, session))).status, 400);
    assert.equal((await recordHandler(req({}, session))).status, 400);
  });

  test("503 when backend signer is not configured", async () => {
    setChainAdapterForTests(new FakeAdapter(false));
    const row = await makeAnalysis();
    assert.equal((await recordHandler(req({ id: row.id }, session))).status, 503);
  });

  test("chain failure surfaces loudly and releases the claim for retry", async () => {
    const row = await makeAnalysis();
    adapter.recordError = new TransactionRevertedError(TX);
    const res = await recordHandler(req({ id: row.id }, session));
    assert.equal(res.status, 502);
    assert.match((await res.json()).error, /reverted/);
    const after = await db.analyzeResult.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(after.sealed, false);
    assert.equal(after.sealedBy, null);
    assert.equal(after.txHash, null);
  });

  test("receipt timeout preserves the hash and retries confirmation without resending", async () => {
    const row = await makeAnalysis();
    adapter.recordError = new Error("Receipt timed out");
    const res = await recordHandler(req({ id: row.id }, session));
    assert.equal(res.status, 202);
    const body = await res.json();
    assert.match(body.error, /still being confirmed.*try again shortly/i);
    assert.equal(body.txHash, undefined);
    const pending = await db.analyzeResult.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(pending.sealed, false);
    assert.equal(pending.sealedBy, "backend_pending");
    assert.equal(pending.txHash, TX);

    adapter.verifyResult = "missing";
    assert.equal((await recordHandler(req({ id: row.id }, session))).status, 202);
    adapter.verifyResult = "ok";
    assert.equal((await recordHandler(req({ id: row.id }, session))).status, 200);
    assert.equal(adapter.recorded.length, 1);
    const sealed = await db.analyzeResult.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(sealed.sealed, true);
    assert.equal(sealed.txHash, TX);
  });

  test("retrying a reverted relayer transaction releases the claim and hash", async () => {
    const row = await makeAnalysis({ sealedBy: "backend_pending", txHash: TX });
    adapter.verifyResult = "reverted";
    assert.equal((await recordHandler(req({ id: row.id }, session))).status, 502);
    const after = await db.analyzeResult.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(after.sealed, false);
    assert.equal(after.sealedBy, null);
    assert.equal(after.txHash, null);
    assert.equal(adapter.recorded.length, 0);
  });

  test("wallet sealing is rejected while a relayer transaction is pending", async () => {
    const row = await makeAnalysis({ sealedBy: "backend_pending", txHash: TX });
    const res = await recordHandler(req({ id: row.id, txHash: TX2 }, session));
    assert.equal(res.status, 409);
    assert.match((await res.json()).error, /relayer seal is already in progress/i);
    const after = await db.analyzeResult.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(after.sealed, false);
    assert.equal(after.txHash, TX);
  });

  test("wallet verification cannot overwrite a claim acquired while it was running", async (t) => {
    const row = await makeAnalysis();
    const verify = adapter.verifyDecision.bind(adapter);
    t.mock.method(adapter, "verifyDecision", async (hash: string, payload: DecisionPayload) => {
      adapter.recordError = new Error("Receipt timed out");
      assert.equal((await recordHandler(req({ id: row.id }, session))).status, 202);
      return verify(hash, payload);
    });

    assert.equal((await recordHandler(req({ id: row.id, txHash: TX2 }, session))).status, 409);
    const after = await db.analyzeResult.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(after.sealed, false);
    assert.equal(after.sealedBy, "backend_pending");
    assert.equal(after.txHash, TX);
  });

  test("a submission whose hash could not be saved keeps the relayer claim", async () => {
    await makeAnalysis({ sealed: true, txHash: TX });
    const row = await makeAnalysis();
    assert.equal((await recordHandler(req({ id: row.id }, session))).status, 202);
    const after = await db.analyzeResult.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(after.sealed, false);
    assert.equal(after.sealedBy, "backend_pending");
    assert.equal(after.txHash, null);
    assert.equal((await recordHandler(req({ id: row.id }, session))).status, 202);
    assert.equal(adapter.recorded.length, 1);
  });
});
