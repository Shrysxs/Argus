import { db } from "@/lib/db";

/** Price of one committee run. Set ANALYSIS_COST_CENTS=0 to make runs free. */
export const ANALYSIS_COST_CENTS = (() => {
  const raw = process.env.ANALYSIS_COST_CENTS;
  const n = raw === undefined || raw === "" ? 100 : Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : 100;
})();
export const SIGNUP_GRANT_CENTS = 2500;

export type CreditKind = "signup_grant" | "analysis" | "refund" | "admin_grant" | "opening_balance";

export class InsufficientCreditsError extends Error {
  constructor(
    public readonly requiredCents: number,
    public readonly balanceCents: number,
  ) {
    super(`Insufficient credits: this costs ${formatCents(requiredCents)}, your balance is ${formatCents(balanceCents)}.`);
    this.name = "InsufficientCreditsError";
  }
}

export const formatCents = (c: number) => `$${(c / 100).toFixed(2)}`;
export const centsToUsd = (c: number) => c / 100;

type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];

/**
 * Atomically debit `cents` and write the ledger row. The conditional UPDATE
 * (plus a CHECK >= 0 constraint) makes overdrafts impossible under concurrency.
 */
export async function chargeCredits(userId: string, cents: number, kind: CreditKind, reference?: string, note?: string) {
  if (!Number.isInteger(cents) || cents < 0) throw new RangeError("chargeCredits: cents must be a non-negative integer");
  return db.$transaction(async (tx: Tx) => {
    const rows = await tx.$queryRaw<{ credits_cents: number }[]>`
      UPDATE "users" SET "credits_cents" = "credits_cents" - ${cents}
      WHERE "id" = ${userId} AND "credits_cents" >= ${cents}
      RETURNING "credits_cents"`;
    if (rows.length === 0) {
      const u = await tx.user.findUnique({ where: { id: userId }, select: { creditsCents: true } });
      throw new InsufficientCreditsError(cents, u?.creditsCents ?? 0);
    }
    const balance = Number(rows[0]!.credits_cents);
    await tx.creditTransaction.create({
      data: { userId, amountCents: -cents, balanceAfterCents: balance, kind, reference, note },
    });
    return { balanceCents: balance };
  });
}

/** Atomically credit `cents` and write the ledger row. */
export async function grantCredits(userId: string, cents: number, kind: CreditKind, reference?: string, note?: string) {
  if (!Number.isInteger(cents) || cents <= 0) throw new RangeError("grantCredits: cents must be a positive integer");
  return db.$transaction((tx: Tx) => creditUser(tx, userId, cents, kind, reference, note));
}

async function creditUser(tx: Tx, userId: string, cents: number, kind: CreditKind, reference?: string, note?: string) {
  const rows = await tx.$queryRaw<{ credits_cents: number }[]>`
    UPDATE "users" SET "credits_cents" = "credits_cents" + ${cents}
    WHERE "id" = ${userId}
    RETURNING "credits_cents"`;
  if (rows.length === 0) throw new Error("User not found");
  const balance = Number(rows[0]!.credits_cents);
  await tx.creditTransaction.create({
    data: { userId, amountCents: cents, balanceAfterCents: balance, kind, reference, note },
  });
  return { balanceCents: balance };
}

const PENDING_PREFIX = "pending:";
// The account page hides pending references instead of linking them as decision IDs.
const REFUNDED_PREFIX = "pending:refunded:";

export async function refundPendingCharge(userId: string, reference: string, cents: number, note: string) {
  if (!reference.startsWith(PENDING_PREFIX) || reference.startsWith(REFUNDED_PREFIX) || cents <= 0) return false;
  return db.$transaction(async (tx: Tx) => {
    const snapshotId = reference.slice(PENDING_PREFIX.length);
    const marker = `${REFUNDED_PREFIX}${snapshotId}`;
    const claimed = await tx.creditTransaction.updateMany({
      where: { userId, kind: "analysis", reference, amountCents: -cents },
      data: { reference: marker },
    });
    if (claimed.count > 1) throw new Error("Multiple charges share a pending reference");
    if (claimed.count !== 1) return false;

    const previousRefund = await tx.creditTransaction.findFirst({
      where: { userId, kind: "refund", reference },
      select: { id: true },
    });
    if (previousRefund) return false;

    const result = await tx.analyzeResult.findFirst({
      where: { userId, snapshotId },
      select: { id: true, responsiveCount: true },
    });
    if (result) {
      await tx.creditTransaction.updateMany({
        where: { userId, kind: "analysis", reference: marker },
        data: { reference: result.id },
      });
      if (result.responsiveCount > 0) return false;
    }
    await creditUser(tx, userId, cents, "refund", result?.id ?? marker, result ? "No analyst produced a valid vote" : note);
    return true;
  });
}

export async function refundStaleCharges(userId?: string) {
  const charges = await db.creditTransaction.findMany({
    where: {
      userId,
      kind: "analysis",
      amountCents: { lt: 0 },
      reference: { startsWith: PENDING_PREFIX, not: { startsWith: REFUNDED_PREFIX } },
      createdAt: { lt: new Date(Date.now() - 10 * 60 * 1000) },
    },
    orderBy: { createdAt: "asc" },
    take: 25,
    select: { id: true, userId: true, reference: true, amountCents: true },
  });
  let refunded = 0;
  for (const charge of charges) {
    if (!charge.reference) continue;
    try {
      if (await refundPendingCharge(charge.userId, charge.reference, -charge.amountCents, "Analysis timed out")) refunded++;
    } catch (err) {
      console.error("Stale analysis charge recovery failed:", charge.id, err);
    }
  }
  return refunded;
}

/** Writes the signup grant ledger entry for a freshly created user (balance already set by the column default). */
export async function recordSignupGrant(userId: string, tx: Tx | typeof db = db) {
  await tx.creditTransaction.create({
    data: { userId, amountCents: SIGNUP_GRANT_CENTS, balanceAfterCents: SIGNUP_GRANT_CENTS, kind: "signup_grant", note: "Starter credits" },
  });
}

export async function listTransactions(userId: string, take = 50) {
  return db.creditTransaction.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take });
}
