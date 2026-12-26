"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Menu, X, Wallet, LogOut } from "lucide-react";
import { cn } from "@workspace/ui/lib/utils";
import { useWallet } from "@/hooks/use-wallet";
import { ThemeToggle } from "@/components/theme-toggle";
import { formatUsd, shortAddress } from "@/lib/format";
import { Logo } from "./logo";

export interface HeaderUser {
  email: string;
  creditsUsd: number;
  isAdmin: boolean;
}

const PUBLIC_NAV = [
  { href: "/decisions", label: "Decisions" },
  { href: "/leaderboard", label: "Leaderboard" },
  { href: "/methodology", label: "Methodology" },
  { href: "/pricing", label: "Pricing" },
];
const HOME = [
  { href: "/", label: "Overview" },
  { href: "/syndicate", label: "Workbench" },
];
const isActive = (pathname: string, href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

export function HeaderClient({ user }: { user: HeaderUser | null }) {
  const pathname = usePathname();
  const next = useSearchParams().get("next");
  // Signed-out visitors to a private page land on /login?next=…; keep the tab they clicked highlighted.
  const highlighted = next && (pathname === "/login" || pathname === "/signup") ? next : pathname;
  const router = useRouter();
  const [navigating, startNavigation] = useTransition();
  const [pendingTab, setPendingTab] = useState<{ href: string; pathname: string; next: string | null } | null>(null);
  const [prefetchTabs, setPrefetchTabs] = useState<ReadonlySet<string>>(() => new Set());
  const [open, setOpen] = useState(false);
  const [logoutFailed, setLogoutFailed] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const { address, error: walletError, isConnecting, isWrongNetwork, connect, disconnect, switchNetwork } = useWallet();

  const nav = [...HOME, ...PUBLIC_NAV, ...(user ? [{ href: "/history", label: "History" }] : [])];

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => setPendingTab(null), [pathname, next]);

  useEffect(() => {
    if (!navigating) setPendingTab(null);
  }, [navigating]);

  useEffect(() => {
    const clearPending = () => setPendingTab(null);
    window.addEventListener("popstate", clearPending);
    return () => window.removeEventListener("popstate", clearPending);
  }, []);

  const desktopHighlight = navigating && pendingTab?.pathname === pathname && pendingTab.next === next
    ? pendingTab.href
    : highlighted;

  function prefetchOnIntent(href: string) {
    setPrefetchTabs((tabs) => tabs.has(href) ? tabs : new Set(tabs).add(href));
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      menuButton.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  async function logout() {
    const res = await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    setLogoutFailed(!res?.ok);
    if (!res?.ok) return;
    router.push("/login");
    router.refresh();
  }

  const walletControl = isWrongNetwork ? (
    <button
      type="button"
      onClick={switchNetwork}
      className="inline-flex h-[38px] items-center gap-1.5 whitespace-nowrap rounded-full press border border-warning/40 bg-warning/10 px-3.5 font-mono text-[13px] text-warning"
    >
      Switch to Monad
    </button>
  ) : address ? (
    <button
      type="button"
      onClick={disconnect}
      title="Disconnect wallet"
      className="inline-flex h-[38px] items-center gap-1.5 whitespace-nowrap rounded-full border border-success/30 bg-success/10 px-3.5 font-mono text-[13px] text-success"
    >
      <span className="size-1.5 rounded-full bg-success" />
      {shortAddress(address)}
    </button>
  ) : (
    <button
      type="button"
      disabled={isConnecting}
      onClick={connect}
      className="inline-flex h-[38px] items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-surface px-3.5 text-[13px] font-medium press hover:bg-surface-2 disabled:opacity-50"
    >
      <Wallet className="size-4" />
      {isConnecting ? "Connecting…" : "Connect wallet"}
    </button>
  );

  return (
    <header className="header-fade sticky top-0 z-40">
      <div className={cn("mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 pb-2 pt-4 sm:px-6", open && "bg-popover xl:bg-transparent")}>
          <Logo />
          <nav className="hidden h-[38px] items-center gap-0.5 rounded-full border border-border bg-surface p-[3px] xl:flex" aria-label="Main">
            {nav.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                prefetch={prefetchTabs.has(item.href) ? true : null}
                onMouseEnter={() => prefetchOnIntent(item.href)}
                onFocus={() => prefetchOnIntent(item.href)}
                onTouchStart={() => prefetchOnIntent(item.href)}
                onNavigate={(event) => {
                  event.preventDefault();
                  setPendingTab({ href: item.href, pathname, next });
                  startNavigation(() => router.push(item.href));
                }}
                aria-current={isActive(pathname, item.href) ? "page" : undefined}
                className={cn(
                  "flex h-full items-center whitespace-nowrap rounded-full px-3 text-[14.5px] font-medium transition-colors",
                  isActive(desktopHighlight, item.href) ? "bg-foreground text-background" : "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
                )}
              >
                {item.label}
              </Link>
            ))}
          </nav>

        <div className="hidden items-center gap-1.5 xl:flex">
          {user && walletControl}
          <ThemeToggle />
          {user ? (
            <>
              <Link
                href="/account"
                aria-current={isActive(pathname, "/account") ? "page" : undefined}
                className="inline-flex h-[38px] items-center gap-2 rounded-full border border-border bg-surface aria-[current=page]:border-foreground px-3.5 text-[13px] press hover:bg-surface-2"
                title={`${user.email} — account & credits`}
              >
                <span className="text-muted-foreground">Credits</span>
                <span className="tabular font-semibold">{formatUsd(user.creditsUsd)}</span>
              </Link>
              <button
                type="button"
                onClick={logout}
                className="inline-flex size-[38px] items-center justify-center rounded-full text-muted-foreground press hover:bg-foreground/5 hover:text-foreground"
                aria-label="Log out"
                title="Log out"
              >
                <LogOut className="size-4" />
              </button>
            </>
          ) : (
            <>
              <Link href="/login" className="inline-flex h-[38px] items-center rounded-full px-3.5 text-[14.5px] font-medium press hover:bg-foreground/5">
                Log in
              </Link>
              <Link href="/signup" className="inline-flex h-[38px] items-center rounded-full bg-foreground px-[18px] text-[14.5px] font-semibold text-background press hover:bg-foreground/90">
                Get started
              </Link>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 xl:hidden">
          <ThemeToggle />
          <button
            ref={menuButton}
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="inline-flex size-[38px] items-center justify-center rounded-full border border-border bg-surface press"
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            aria-controls="mobile-menu"
          >
            {open ? <X className="size-4" /> : <Menu className="size-4" />}
          </button>
        </div>
      </div>

      {open && (
        <div id="mobile-menu" className="bg-popover px-4 pb-4 shadow-[0_24px_32px_-24px_color-mix(in_oklab,var(--shadow-color)_30%,transparent)] motion-safe:transition-opacity motion-safe:duration-150 motion-safe:starting:opacity-0 xl:hidden">
          <nav className="flex flex-col py-2" aria-label="Mobile">
            {nav.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onNavigate={() => setOpen(false)}
                aria-current={isActive(pathname, item.href) ? "page" : undefined}
                className={cn("py-2.5 text-base", isActive(highlighted, item.href) ? "font-semibold text-foreground" : "text-muted-foreground")}
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="flex flex-wrap items-center gap-2 pt-3">
            {user ? (
              <>
                {walletControl}
                <Link href="/account" onNavigate={() => setOpen(false)} className="inline-flex h-10 items-center rounded-full border border-border px-4 font-mono text-xs">
                  {formatUsd(user.creditsUsd)} credits
                </Link>
                <button type="button" onClick={logout} className="inline-flex h-10 items-center rounded-full border border-border px-4 text-xs">
                  Log out
                </button>
              </>
            ) : (
              <>
                <Link href="/login" onNavigate={() => setOpen(false)} className="inline-flex h-10 items-center rounded-full border border-border px-4 text-xs">Log in</Link>
                <Link href="/signup" onNavigate={() => setOpen(false)} className="inline-flex h-10 items-center rounded-full bg-foreground px-4 text-xs font-semibold text-background">Get started</Link>
              </>
            )}
          </div>
        </div>
      )}

      {(logoutFailed || (user && walletError)) && (
        <p role="alert" className="bg-surface px-4 py-2 text-center text-xs text-destructive wrap-anywhere">
          {logoutFailed ? "You are still logged in: the log out request failed. Try again." : `Wallet: ${walletError}`}
        </p>
      )}
    </header>
  );
}
