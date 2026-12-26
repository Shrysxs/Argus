import { randomUUID } from "node:crypto";
import { fetchSnapshot } from "@argus/data-layer";
import { db } from "@/lib/db";
import { ANALYSIS_COST_CENTS, chargeCredits, refundPendingCharge, refundStaleCharges } from "@/lib/billing";
import { runAnalysis, type RunAnalysisInput } from "./run-analysis";
import type { AnalysisResponse } from "./types";

/**
 * Charge for a run up front (InsufficientCreditsError → 402), then run it.
 * Refunds automatically if the run throws or no analyst produced a valid vote.
 */
export async function runPaidAnalysis(
  input: RunAnalysisInput & { costCents?: number },
): Promise<AnalysisResponse & { chargedCents: number }> {
  const cost = input.costCents ?? ANALYSIS_COST_CENTS;
  if (cost <= 0) return { ...(await runAnalysis(input)), chargedCents: cost };

  const snapshotId = randomUUID();
  const chargeRef = `pending:${snapshotId}`;
  await refundStaleCharges(input.userId);
  await chargeCredits(input.userId, cost, "analysis", chargeRef);

  let result: AnalysisResponse;
  try {
    result = await runAnalysis({
      ...input,
      onEvent: (event) => {
        if (event.type !== "result") input.onEvent?.(event);
      },
      deps: {
        ...input.deps,
        // A stored result remains traceable to its charge even if settlement is interrupted.
        fetchSnapshot: async (asset) => ({
          ...(await (input.deps?.fetchSnapshot ?? fetchSnapshot)(asset)),
          snapshotId,
        }),
      },
    });
  } catch (err) {
    await refundPendingCharge(input.userId, chargeRef, cost, "Analysis failed before completion").catch((refundError) => {
      console.error("Analysis refund failed:", chargeRef, refundError);
    });
    throw err;
  }

  let chargedCents = 0;
  if (result.responsiveCount === 0) {
    await refundPendingCharge(input.userId, chargeRef, cost, "No analyst produced a valid vote");
  } else {
    const settled = await db.creditTransaction.updateMany({
      where: { userId: input.userId, kind: "analysis", reference: chargeRef },
      data: { reference: result.id },
    });
    if (settled.count === 1) chargedCents = cost;
  }
  const response = { ...result, chargedCents };
  input.onEvent?.({ type: "result", result: response });
  return response;
}
