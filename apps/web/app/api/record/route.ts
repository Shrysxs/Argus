import { NextResponse } from "next/server";
import { TransactionRevertedError } from "@argus/chain-adapters";
import { getSessionUser } from "@/lib/auth/session";
import { checkRateLimit, recordFailedAttempt } from "@/lib/auth/rate-limit";
import { db } from "@/lib/db";
import { getChainAdapter, explorerTxUrl } from "@/lib/chain";
import { buildSealPayload, isSealable } from "@/lib/analysis/seal-payload";
import { expirePublicData } from "@/lib/public-data";

export const maxDuration = 90;

const RECORD_MAX_ATTEMPTS = 10;
const BACKEND_PENDING = "backend_pending";

function confirmationPending() {
  return NextResponse.json(
    { error: "The relayer seal is still being confirmed. Please try again shortly." },
    { status: 202 },
  );
}

/**
 * Seal a stored analysis on-chain.
 *
 * Body: { id: string, txHash?: string }
 *  - Without txHash, the backend relayer signs and sends the transaction.
 *  - With txHash (user-signed in their wallet), the transaction is fetched
 *    from the chain and its DecisionRecorded event must match the stored
 *    analysis exactly before the record is marked sealed.
 *
 * The sealed values always come from the database row, never the request.
 */
export async function POST(req: Request) {
  const user = await getSessionUser(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rateLimitKey = `record:${user.id}`;
  const limitCheck = await checkRateLimit(rateLimitKey, RECORD_MAX_ATTEMPTS);
  if (!limitCheck.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded for on-chain recording. Please try again later.", retryAfterSeconds: limitCheck.retryAfterSeconds },
      { status: 429 },
    );
  }
  await recordFailedAttempt(rateLimitKey);

  const body = (await req.json().catch(() => null)) as { id?: unknown; txHash?: unknown } | null;
  const id = typeof body?.id === "string" ? body.id.trim() : "";
  if (!id) {
    return NextResponse.json({ error: "Invalid payload: analysis id is required" }, { status: 400 });
  }
  const clientTxHash = body?.txHash;
  if (clientTxHash !== undefined && (typeof clientTxHash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(clientTxHash))) {
    return NextResponse.json({ error: "Invalid payload: txHash must be a 32-byte hex string" }, { status: 400 });
  }

  const row = await db.analyzeResult.findFirst({ where: { id, userId: user.id } });
  if (!row) {
    return NextResponse.json({ error: "Analysis not found" }, { status: 404 });
  }
  if (row.sealed) {
    return NextResponse.json({ error: "Analysis is already sealed on-chain", txHash: row.txHash }, { status: 409 });
  }
  if (!isSealable(row)) {
    return NextResponse.json(
      { error: "This analysis did not reach quorum and cannot be sealed" },
      { status: 422 },
    );
  }

  const payload = buildSealPayload(row);
  const adapter = getChainAdapter();
  const unsealed = { id, userId: user.id, sealed: false };
  const unclaimed = { ...unsealed, sealedBy: null, txHash: null };
  const pending = { ...unsealed, sealedBy: BACKEND_PENDING };

  try {
    if (typeof clientTxHash === "string") {
      if (row.sealedBy === BACKEND_PENDING) {
        return NextResponse.json(
          { error: "A relayer seal is already in progress. Retry with the Argus relayer to confirm it." },
          { status: 409 },
        );
      }
      const reused = await db.analyzeResult.findFirst({ where: { txHash: clientTxHash.toLowerCase() } });
      if (reused) {
        return NextResponse.json({ error: "This transaction is already linked to another analysis" }, { status: 409 });
      }

      let verified;
      try {
        verified = await adapter.verifyDecision(clientTxHash, payload);
      } catch (err) {
        return NextResponse.json(
          { error: `Transaction verification failed: ${err instanceof Error ? err.message : String(err)}` },
          { status: 422 },
        );
      }

      const updated = await db.analyzeResult.updateMany({
        where: unclaimed,
        data: {
          sealed: true,
          txHash: clientTxHash.toLowerCase(),
          sealedAt: new Date(),
          sealedBy: "client",
          signerAddress: verified.sender,
        },
      });
      if (updated.count === 0) {
        return NextResponse.json({ error: "A seal for this analysis is already in progress or has completed" }, { status: 409 });
      }
      expirePublicData();
      return NextResponse.json({ txHash: clientTxHash.toLowerCase(), explorerUrl: explorerTxUrl(clientTxHash), signer: verified.sender });
    }

    const retrying = row.sealedBy === BACKEND_PENDING;
    let txHash = retrying ? row.txHash : null;
    if (retrying && !txHash) return confirmationPending();

    if (!retrying) {
      if (!adapter.signerConfigured) {
        return NextResponse.json(
          { error: "Backend signer is not configured. Connect a wallet to seal with your own signature." },
          { status: 503 },
        );
      }
      const claimed = await db.analyzeResult.updateMany({
        where: unclaimed,
        data: { sealedBy: BACKEND_PENDING },
      });
      if (claimed.count === 0) return confirmationPending();
    }

    try {
      if (txHash) {
        await adapter.verifyDecision(txHash, payload);
      } else {
        await adapter.recordDecision(payload, async (hash) => {
          txHash = hash.toLowerCase();
          const stored = await db.analyzeResult.updateMany({
            where: { ...pending, txHash: null },
            data: { txHash },
          });
          if (stored.count === 0) throw new Error("Could not save the submitted relayer transaction");
        });
      }
      if (!txHash) throw new Error("Relayer did not report a submitted transaction");

      const updated = await db.analyzeResult.updateMany({
        where: { ...pending, txHash },
        data: { sealed: true, sealedAt: new Date(), sealedBy: "backend" },
      });
      if (updated.count === 0) {
        return NextResponse.json({ error: "The relayer seal was already resolved" }, { status: 409 });
      }
      expirePublicData();
      return NextResponse.json({ txHash, explorerUrl: explorerTxUrl(txHash) });
    } catch (err) {
      if (txHash && !(err instanceof TransactionRevertedError)) {
        console.error("API /api/record: cannot confirm relayer seal", { id, txHash, error: err });
        return confirmationPending();
      }
      await db.analyzeResult.updateMany({
        where: { ...pending, txHash },
        data: { sealedBy: null, txHash: null },
      });
      throw err;
    }
  } catch (err: unknown) {
    console.error("API /api/record execution error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "On-chain record failed" },
      { status: 502 },
    );
  }
}
