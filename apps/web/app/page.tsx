import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { MONAD_TESTNET_EXPLORER_URL } from "@argus/chain-adapters/browser";
import { publicChainConfig } from "@/lib/chain-public";
import SpotlightCard from "@/components/react-bits/SpotlightCard";
import { OfficeScene, VaultScene } from "@/components/scenes";
import { ArrowRight } from "lucide-react";
import { AGENT_ROSTER } from "@/lib/agents";
import { cachedPublicStats, cachedSealedDecisions } from "@/lib/public-data";
import { DecisionCard } from "@/components/decision-card";
import { AssetIcon } from "@/components/asset-icon";
import { VoteBadge } from "@/components/vote-badge";
import { timeAgo } from "@/lib/format";
import { LiveRefresh } from "@/components/live-refresh";

export const metadata: Metadata = {
  description: "Five AI analysts assess crypto assets independently. Explore their sealed decisions, verify the source data and compare public track records.",
};

const STEPS = [
  {
    title: "Snapshot",
    body: "Live price, ~210 days of history, technical indicators and sentiment are captured once, then given a digital fingerprint (SHA-256 hash) so any later edit shows.",
  },
  {
    title: "Deliberate",
    body: "Five analysts with distinct, versioned frameworks vote independently on the same snapshot — no shared context, no groupthink.",
  },
  {
    title: "Consensus",
    body: "Votes are combined by a deterministic, published formula. Splits and missing analysts are flagged, never hidden.",
  },
  {
    title: "Seal",
    body: "The decision, data hash and prompt hash are written to Monad. The full reasoning lives off-chain, bound by hash.",
  },
];

async function loadHome() {
  try {
    const [stats, recent] = await Promise.all([cachedPublicStats(), cachedSealedDecisions({ pageSize: 6 })]);
    return { stats, recent: recent.items, failed: false };
  } catch (error) {
    console.error("Landing page: live data unavailable", error);
    return { stats: null, recent: [], failed: true };
  }
}

export default async function LandingPage() {
  const { stats, recent, failed } = await loadHome();
  const featured = recent[0];
  const chain = publicChainConfig();

  return (
    <div>
      <LiveRefresh />
      {/* Hero */}
      <section className="mx-auto grid max-w-7xl gap-6 px-4 pt-8 sm:px-6 sm:pt-12 lg:grid-cols-[minmax(0,4.3fr)_minmax(0,7.7fr)] lg:items-center">
        <div>
          <h1 className="rise-in font-serif text-4xl leading-[1.05] sm:text-5xl lg:text-[2.6rem] xl:text-[3.25rem]">
            An AI investment committee you can audit.
          </h1>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
              Five AI analysts assess each crypto asset independently. The decision and fingerprints of the data and instructions behind it
              are sealed on-chain. Every analyst’s track record is public.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href="/signup" className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-foreground px-6 sm:w-auto text-sm font-semibold text-background press hover:bg-foreground/90">
                Start analyzing <ArrowRight className="size-4" />
              </Link>
              <Link href="/decisions" className="inline-flex h-12 w-full items-center justify-center rounded-full border border-border bg-surface px-6 text-sm press hover:bg-surface-2 sm:w-auto">
                Browse sealed decisions
              </Link>
            </div>
            <p className="mt-4 text-balance text-xs text-muted-foreground">Live on Monad testnet. Free starter credits, no card required. Not financial advice.</p>
        </div>

        <div className="min-w-0">
          <OfficeScene />
        </div>
      </section>

      {failed && (
        <p role="status" className="mx-auto mt-6 max-w-7xl px-4 text-sm text-warning sm:px-6">
          Live feed unavailable: sealed decisions and counts could not be loaded. Refresh to try again.
        </p>
      )}

      {/* The record so far */}
      <div className="mx-auto max-w-7xl px-4 pb-4 pt-5 sm:px-6">
        <div className="grid gap-2 overflow-hidden rounded-xl border border-border bg-surface lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          {featured ? (
            <Link href={`/d/${featured.id}`} className="block p-5 transition-colors hover:bg-surface-2 focus-visible:-outline-offset-2">
              <p className="flex justify-between gap-2 text-sm font-medium">
                Latest sealed decision <span className="text-right text-xs font-normal text-muted-foreground">{timeAgo(featured.sealedAt ?? featured.createdAt)}</span>
              </p>
              <div className="mt-3 flex items-center gap-3">
                <AssetIcon symbol={featured.asset} size={48} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-ticker text-xl font-semibold tracking-[-0.01em]">{featured.asset}</p>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <VoteBadge vote={featured.recommendation} />
                    <span className="tabular font-mono text-xs text-muted-foreground">{featured.confidence.toFixed(1)}%</span>
                  </div>
                </div>
                <span className="max-w-20 text-right text-xs font-medium underline underline-offset-4 sm:max-w-none sm:text-sm">See the votes</span>
              </div>
            </Link>
          ) : (
            <p className="p-5 text-sm text-muted-foreground">{failed ? "Decision record unavailable" : "No decision has been sealed yet."}</p>
          )}
          <dl className="grid grid-cols-3">
            {[
              ["Decisions sealed", stats ? stats.sealedDecisions : "—"] as const,
              stats && stats.assetsCovered > 0
                ? (["Assets covered", stats.assetsCovered] as const)
                : (["Assets supported", "100+"] as const),
              ["Independent analysts", AGENT_ROSTER.length] as const,
            ].map(([label, value]) => (
              <div key={label} className="grid grid-rows-subgrid row-span-2 justify-items-center gap-4 px-2 py-4 text-center sm:p-5">
                <dt className="self-end text-xs text-muted-foreground sm:text-sm">{label}</dt>
                <dd className="tabular self-start text-2xl font-semibold wrap-anywhere sm:text-3xl">{value.toLocaleString("en-US")}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>

      {/* How it works */}
      <section className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <h2 className="max-w-3xl font-serif text-3xl">From raw market data to a decision anyone can re-check</h2>
        <ol className="mt-6 grid md:grid-cols-4">
          {STEPS.map((step, i) => (
            <li key={step.title} className="relative flex gap-4 pb-6 last:pb-0 md:block md:pb-0 md:pr-8">
              {i < STEPS.length - 1 && (
                <span aria-hidden="true" className="absolute bottom-0 left-4 top-8 w-px bg-foreground/20 md:bottom-auto md:left-8 md:right-0 md:top-4 md:h-px md:w-auto" />
              )}
              <span aria-hidden="true" className="tabular relative flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground text-sm font-semibold text-background">
                {i + 1}
              </span>
              <div>
                <h3 className="pt-1 text-lg font-semibold md:mt-3 md:pt-0">{step.title}</h3>
                <p className="mt-2 max-w-prose text-sm leading-relaxed text-muted-foreground">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* Committee */}
      <section className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <h2 className="font-serif text-3xl">Five frameworks that rarely agree</h2>
          <Link href="/leaderboard" className="inline-flex min-h-6 items-center text-sm font-medium underline underline-offset-4">
            See their track records
          </Link>
        </div>
        <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {AGENT_ROSTER.map((a) => (
            <li key={a.id}>
              <SpotlightCard
                className="flex h-full items-center rounded-xl p-0 sm:block"
                spotlightColor="var(--foreground)"
                intensity={0.08}
                style={{ "--spotlight-card-surface": "var(--surface)", "--spotlight-card-border": "var(--border)", "--spotlight-card-shadow": "none" } as React.CSSProperties}
              >
                <Image src={`/agents/${a.id}.webp`} alt="" width={1024} height={1024} quality={90} sizes="(min-width: 1280px) 234px, (min-width: 1024px) calc((100vw - 112px) / 5), (min-width: 640px) calc((100vw - 64px) / 2), 112px" className="aspect-square w-28 shrink-0 object-cover dark:brightness-[0.86] sm:aspect-4/3 sm:w-full" />
                <div className="p-4 sm:p-5">
                  <h3 className="text-base font-semibold">{a.name}</h3>
                  <p className="mt-1 text-sm">{a.bias}.</p>
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{a.framework}</p>
                </div>
              </SpotlightCard>
            </li>
          ))}
        </ul>
      </section>

      {/* Trust */}
      <section className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div className="grid items-center gap-8 rounded-2xl border border-border bg-surface p-5 md:p-7 lg:grid-cols-2">
          <div>
          <h2 className="font-serif text-3xl">Every claim on this site can be checked without us</h2>
          <p className="mt-4 max-w-3xl text-muted-foreground">
            Each decision page has a “Verify independently” button that recomputes every hash in your browser and reads the
              on-chain event straight from a public Monad RPC. <mark>If the decision, data or prompts were edited after sealing, it fails.</mark>
          </p>
            <dl className="mt-6 divide-y divide-border text-sm">
            {[
              ["Data hash", "The exact market snapshot every analyst saw."],
              ["Prompt hash", "The exact versioned instructions each analyst followed."],
              ["Reasoning hash", "Every vote, confidence score and sentence of reasoning."],
              ["On-chain event", "Asset, decision, confidence and hashes, emitted by a contract that holds no funds."],
            ].map(([t, b]) => (
              <div key={t} className="grid gap-x-4 py-3 sm:grid-cols-[8rem_1fr]">
                <dt className="font-semibold">{t}</dt>
                <dd className="text-muted-foreground">{b}</dd>
              </div>
            ))}
          </dl>
          <dl className="mt-6 space-y-2 text-sm">
            <div className="relative pl-11">
              <dt className="font-semibold">
                <AssetIcon symbol="MON" size={32} className="absolute left-0 top-0" />
                <span>Registry contract <span className="text-xs font-normal text-muted-foreground">· Monad testnet</span></span>
              </dt>
              <dd>
                <a href={`${MONAD_TESTNET_EXPLORER_URL}/address/${chain.registryAddress}`} target="_blank" rel="noreferrer" className="break-all font-mono text-xs underline">
                  {chain.registryAddress}
                </a>
              </dd>
            </div>
            <div>
              <dt className="font-semibold">Public RPC</dt>
              <dd className="break-all font-mono text-xs">{chain.rpcUrl}</dd>
            </div>
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">Records are on Monad testnet: no real funds, and a test network can be reset.</p>
          <a href="https://github.com/Shrysxs/Argus" target="_blank" rel="noreferrer" className="mr-6 mt-6 inline-flex min-h-6 items-center text-sm font-medium underline underline-offset-4">
            Source code
          </a>
          <Link href="/methodology#verify" className="mt-6 inline-flex min-h-6 items-center text-sm font-medium underline underline-offset-4">
            Read the methodology
          </Link>
          </div>
          <VaultScene />
        </div>
      </section>

      {/* Recent */}
      {recent.length > 0 && (
        <section className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
          <div className="mb-4 flex items-end justify-between">
            <h2 className="font-serif text-3xl">Recently sealed</h2>
            <Link href="/decisions" className="inline-flex min-h-6 items-center text-sm font-medium underline underline-offset-4">
              View all
            </Link>
          </div>
          <ul className="grid gap-4 md:grid-cols-3">
            {recent.map((d) => (
              <DecisionCard key={d.id} d={d} />
            ))}
          </ul>
        </section>
      )}

      {/* CTA */}
      <section className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div className="flex flex-col items-start justify-between gap-4 rounded-2xl bg-foreground p-6 text-background sm:px-8 md:flex-row md:items-center">
          <div>
            <h2 className="font-serif text-2xl">Convene your first committee</h2>
            <p className="mt-1 text-sm opacity-70">Starter credits included. Results in under a minute.</p>
          </div>
          <Link href="/signup" className="inline-flex h-12 items-center gap-2 rounded-full bg-background px-6 text-sm font-semibold text-foreground press hover:bg-background/90">
            Create a free account
          </Link>
        </div>
      </section>
    </div>
  );
}
