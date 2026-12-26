import { revalidateTag, unstable_cache } from "next/cache";
import { getPublicStats, listSealedDecisions, type ListOptions } from "@/lib/decisions";
import { getLeaderboard } from "@/lib/leaderboard";

const options = { revalidate: 30, tags: ["public-decisions"] };

type SealedDecisions = Awaited<ReturnType<typeof listSealedDecisions>>;
type SealedDecision = SealedDecisions["items"][number];

// Cached values are JSON, so dates arrive as strings on cache hits. The format helpers accept both.
type CachedSealedDecisions = Omit<SealedDecisions, "items"> & {
  items: (Omit<SealedDecision, "createdAt" | "sealedAt"> & { createdAt: Date | string; sealedAt: Date | string | null })[];
};

export const cachedSealedDecisions: (options?: ListOptions) => Promise<CachedSealedDecisions> =
  unstable_cache(listSealedDecisions, ["sealed-decisions"], options);
export const cachedPublicStats = unstable_cache(getPublicStats, ["public-stats"], options);
export const cachedLeaderboard = unstable_cache(() => getLeaderboard(), ["leaderboard"], options);

export function expirePublicData() {
  try {
    revalidateTag("public-decisions", { expire: 0 });
  } catch (error) {
    console.warn("Failed to expire public decision data:", error);
  }
}
