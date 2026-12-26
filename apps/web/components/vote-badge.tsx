import { cn } from "@workspace/ui/lib/utils";

const STYLES: Record<string, string> = {
  BUY: "text-white border-buy-fill",
  SELL: "text-white border-sell-fill",
  HOLD: "text-hold-fill-foreground border-hold-fill",
};

export function voteTextClass(vote: string | null | undefined): string {
  return vote === "BUY" ? "text-buy" : vote === "SELL" ? "text-sell" : vote === "HOLD" ? "text-hold" : "text-muted-foreground";
}

export function voteBgClass(vote: string | null | undefined): string {
  return vote === "BUY" ? "bg-buy-fill" : vote === "SELL" ? "bg-sell-fill" : vote === "HOLD" ? "bg-hold-fill" : "bg-muted-foreground";
}

export function VoteBadge({ vote, className }: { vote: string | null | undefined; className?: string }) {
  const label = vote && vote !== "NONE" ? vote : "NO CONSENSUS";
  const style = STYLES[vote ?? ""];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center whitespace-nowrap rounded-sm border px-2 py-0.5 font-mono text-xs font-bold tracking-wider",
        style ? [style, voteBgClass(vote)] : "border-border bg-muted text-muted-foreground",
        className,
      )}
    >
      {label}
    </span>
  );
}
