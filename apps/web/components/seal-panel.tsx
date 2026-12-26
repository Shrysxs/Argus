"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink } from "lucide-react";
import type { DecisionPayload } from "@argus/shared-types";
import { explorerTxUrl } from "@argus/chain-adapters/browser";
import { Spinner } from "@workspace/ui/components/spinner";
import { useWallet } from "@/hooks/use-wallet";
import { ApiError, sealAnalysis } from "@/lib/api";
import { shortAddress, shortHash } from "@/lib/format";
import { AssetIcon } from "./asset-icon";

type Mode = "wallet" | "relayer";

export function SealPanel({ analysisId, payload }: { analysisId: string; payload: DecisionPayload }) {
  const { address, isConnecting, error: walletError, isWrongNetwork, connect, switchNetwork, adapter } = useWallet();
  const [mode, setMode] = useState<Mode>(address ? "wallet" : "relayer");
  const [busy, setBusy] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [submittedHash, setSubmittedHash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  async function seal() {
    setError(null);
    try {
      if (mode === "wallet") {
        let hash = submittedHash;
        if (!hash) {
          if (!address) return void (await connect());
          if (isWrongNetwork) return void (await switchNetwork());
          setBusy("Confirm in your wallet…");
          ({ txHash: hash } = await adapter.recordDecision(payload));
          setSubmittedHash(hash);
        }
        setBusy("Verifying on-chain…");
        await sealAnalysis(analysisId, hash);
        setTxHash(hash);
        router.refresh();
      } else {
        setBusy("Submitting via relayer…");
        const res = await sealAnalysis(analysisId);
        if ("error" in res && typeof res.error === "string") {
          setError(res.error);
          return;
        }
        setTxHash(res.txHash);
        router.refresh();
      }
    } catch (err) {
      // A reverted transaction can never verify, so let the user sign a new one.
      if (err instanceof ApiError && err.status === 422 && /reverted/i.test(err.message)) setSubmittedHash(null);
      setError(err instanceof Error ? err.message : "Sealing failed");
    } finally {
      setBusy(null);
    }
  }

  if (txHash) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-success/30 bg-success/10 px-3 py-2 text-xs text-success">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <AssetIcon symbol="MON" size={20} /> Sealed on Monad testnet
        </span>
        <a href={explorerTxUrl(txHash)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono underline">
          {shortHash(txHash)} <ExternalLink className="size-3" />
        </a>
      </div>
    );
  }

  const label = submittedHash ? "Retry verification"
    : mode === "wallet"
      ? !address
        ? "Connect wallet to seal"
        : isWrongNetwork
          ? "Switch to Monad testnet"
          : "Seal with my wallet"
      : "Seal via Argus relayer";

  return (
    <div className="space-y-2.5">
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <AssetIcon symbol="MON" size={20} /> Monad testnet
      </p>
      <fieldset className="grid grid-cols-2 gap-2" aria-label="Signer" disabled={busy !== null || submittedHash !== null}>
        {(
          [
            ["wallet", "Your wallet", address ? shortAddress(address) : "You pay gas · you are the signer"],
            ["relayer", "Argus relayer", "No gas · signed by Argus"],
          ] as const
        ).map(([value, title, sub]) => (
          <label
            key={value}
            className={`cursor-pointer rounded-sm border px-3 py-2 text-xs transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring ${
              mode === value ? "border-brass bg-surface-2" : "border-border hover:border-brass/40"
            }`}
          >
            <input type="radio" name="signer" value={value} checked={mode === value} onChange={() => setMode(value)} className="sr-only" />
            <span className="block font-medium">{title}</span>
            <span className="block font-mono text-xs text-muted-foreground">{sub}</span>
          </label>
        ))}
      </fieldset>
      <button
        type="button"
        onClick={seal}
        disabled={busy !== null || (mode === "wallet" && !submittedHash && isConnecting)}
        className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-sm bg-foreground text-xs font-bold text-background transition-colors hover:bg-foreground/90 disabled:opacity-60"
      >
        {busy ? (
          <>
            <Spinner className="text-background" /> {busy}
          </>
        ) : (
          label
        )}
      </button>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {mode === "wallet" && walletError && <p role="alert" className="text-xs text-destructive">{walletError}</p>}
    </div>
  );
}
