import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { cachedSealedDecisions } from "@/lib/public-data";
import { PageContainer, PageHeader } from "@/components/page-header";
import { DecisionRow } from "@/components/decision-row";
import { DecisionCard } from "@/components/decision-card";
import { Pagination } from "@/components/pagination";
import { voteBgClass } from "@/components/vote-badge";
import { LiveRefresh } from "@/components/live-refresh";

export const metadata: Metadata = {
  title: "Sealed decisions",
  description: "Every Argus committee decision that has been sealed on-chain, with votes, reasoning and source data.",
};

type Props = { searchParams: Promise<{ page?: string | string[]; asset?: string | string[]; view?: string | string[] }> };

const PAGE_SIZE = 25;

const COLUMNS = ["BUY", "HOLD", "SELL", "NONE"] as const;

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default async function DecisionsPage({ searchParams }: Props) {
  const sp = await searchParams;
  const rawPage = first(sp.page) ?? "";
  const page = /^\d+$/.test(rawPage) ? Math.min(1_000_000, Math.max(1, Number(rawPage))) : 1;
  const asset = first(sp.asset)?.toUpperCase().replace(/[^A-Z0-9]/g, "") || undefined;
  const view = first(sp.view) === "table" ? "table" : "wall";
  const hrefFor = (p: number, v: string = view) => `/decisions?page=${p}&view=${v}${asset ? `&asset=${asset}` : ""}`;

  const data = await cachedSealedDecisions({ page, asset, pageSize: PAGE_SIZE });
  if (page > data.totalPages) redirect(hrefFor(data.totalPages));

  return (
    <PageContainer className="space-y-4">
      <LiveRefresh />
      <PageHeader
        title="Sealed decisions"
        description="Every decision here has its data, prompt and reasoning hashes recorded on Monad. Open any one to verify it yourself."
        actions={
          <form className="flex flex-wrap items-center gap-2" action="/decisions">
            <input type="hidden" name="view" value={view} />
            {(["wall", "table"] as const).map((v) => (
              <Link
                key={v}
                href={hrefFor(page, v)}
                aria-current={view === v ? "page" : undefined}
                className={`rounded-full px-3 py-2 text-xs font-medium capitalize ${view === v ? "bg-foreground text-background" : "border border-border bg-surface"}`}
              >
                {v}
              </Link>
            ))}
            <input
              name="asset"
              defaultValue={asset}
              placeholder="Asset, e.g. BTC"
              className="h-9 w-36 rounded-sm sm:w-44 border border-border bg-surface px-3 font-ticker text-xs font-semibold tracking-[-0.01em] uppercase placeholder:normal-case placeholder:text-muted-foreground focus:border-brass"
              aria-label="Filter by asset"
            />
            <button className="h-9 rounded-sm border border-border px-3 text-xs hover:bg-surface-2">Filter</button>
            {asset && (
              <Link href="/decisions" className="inline-flex h-9 items-center px-2 text-xs text-muted-foreground">
                Clear
              </Link>
            )}
          </form>
        }
      />

      {data.items.length === 0 ? (
        <div className="rounded-md border border-dashed border-border p-12 text-center">
          <p className="font-serif text-lg font-semibold">
            No sealed{asset && <> <span className="font-ticker tracking-[-0.01em]">{asset}</span></>} decisions yet
          </p>
          <p className="mt-1 text-sm text-muted-foreground">Sealed committee decisions will appear here the moment they land on-chain.</p>
          <Link href="/syndicate" className="mt-5 inline-flex h-9 items-center rounded-sm bg-foreground px-4 text-xs font-semibold text-background">
            Run the first one
          </Link>
        </div>
      ) : (
        <>
          <p className="font-mono text-xs text-muted-foreground">
            {data.total.toLocaleString()} sealed decision{data.total === 1 ? "" : "s"}
            {asset && <> for <span className="font-ticker font-semibold tracking-[-0.01em]">{asset}</span></>}
          </p>
          {view === "table" ? (
            <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
              {data.items.map((d) => (
                <DecisionRow key={d.id} d={d} />
              ))}
            </ul>
          ) : (
            <div className="grid items-start gap-4 md:grid-cols-3">
              {COLUMNS.map((vote) => {
                const items = data.items.filter((d) => d.recommendation === vote);
                // "No consensus" only takes a column when there is something in it.
                if (vote === "NONE" && items.length === 0) return null;
                return (
                  <section key={vote} className="rounded-2xl bg-surface-2 p-3">
                    <h2 className="flex items-center justify-between px-1 pb-3 text-xs font-semibold tracking-widest">
                      <span className="flex items-center gap-2">
                        <span className={`size-2.5 rounded-full ${voteBgClass(vote)}`} /> {vote === "NONE" ? "NO CONSENSUS" : vote}
                      </span>
                      <span className="font-mono text-muted-foreground">{items.length}</span>
                    </h2>
                    <ul className="space-y-3">
                      {items.map((d) => (
                        <DecisionCard key={d.id} d={d} />
                      ))}
                    </ul>
                  </section>
                );
              })}
            </div>
          )}
          <Pagination page={data.page} totalPages={data.totalPages} hrefFor={hrefFor} />
        </>
      )}
    </PageContainer>
  );
}
