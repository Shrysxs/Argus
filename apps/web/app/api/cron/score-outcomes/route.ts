import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { refundStaleCharges } from "@/lib/billing";
import { scorePendingOutcomes } from "@/lib/outcomes";
import { expirePublicData } from "@/lib/public-data";

export const maxDuration = 300;

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Scores sealed decisions whose horizon has passed. Invoked by Vercel Cron (Authorization: Bearer $CRON_SECRET). */
export async function GET(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const [scoring, refunds] = await Promise.allSettled([scorePendingOutcomes(), refundStaleCharges()]);
  const refunded = refunds.status === "fulfilled" ? refunds.value : 0;
  if (refunds.status === "rejected") console.error("Stale analysis charge sweep failed:", refunds.reason);
  if (scoring.status === "rejected") {
    console.error("score-outcomes failed:", scoring.reason);
    return NextResponse.json({ error: "Outcome scoring failed.", refunded }, { status: 500 });
  }
  const result = scoring.value;
  if (result.scored.length) expirePublicData();
  if (result.failed.length) console.warn("score-outcomes failures:", result.failed);
  return NextResponse.json({ scored: result.scored.length, failed: result.failed, remaining: result.remaining, refunded });
}
