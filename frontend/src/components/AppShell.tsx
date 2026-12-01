"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { motion } from "motion/react";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { ChevronRight, Cpu, LayoutDashboard, LogOut, Settings } from "lucide-react";
import clsx from "clsx";
import { api, token, type Health, type Overview, type User } from "@/lib/api";
import { Logo } from "./Logo";
import { Pulse } from "./motion";

const NAV = [
  { group: "Monitor", items: [{ href: "/app", label: "Overview", icon: LayoutDashboard, badge: true }] },
  { group: "Model", items: [{ href: "/app/model", label: "Model card", icon: Cpu, badge: false }] },
  { group: "Workspace", items: [{ href: "/app/settings", label: "Settings", icon: Settings, badge: false }] },
];
const FLAT = NAV.flatMap((g) => g.items);

/** Fetch helper with loading/error state and a reload function. */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    if (!path) return;
    try {
      setData(await api<T>(path));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed");
    } finally {
      setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    // State is only set after the fetch resolves (async), the documented data-fetching case.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  return { data, error, loading, reload: load, setData };
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const { data: health } = useApi<Health>("/api/health");
  const { data: overview, reload: reloadOverview } = useApi<Overview>("/api/overview");

  useEffect(() => {
    if (!token.get()) {
      router.replace("/login");
      return;
    }
    api<User>("/api/auth/me").then(setUser).catch(() => router.replace("/login"));
  }, [router]);

  // Refresh the open-incident count on navigation (skipping the first render, which useApi
  // already fetched) and whenever a page reports that incidents changed.
  const firstPath = useRef(true);
  useEffect(() => {
    if (firstPath.current) {
      firstPath.current = false;
      return;
    }
    reloadOverview();
  }, [pathname, reloadOverview]);
  useEffect(() => {
    const on = () => reloadOverview();
    window.addEventListener("tracewise:incidents-changed", on);
    return () => window.removeEventListener("tracewise:incidents-changed", on);
  }, [reloadOverview]);

  const active = (href: string) => (href === "/app" ? pathname === "/app" || pathname.startsWith("/app/analyses") || pathname.startsWith("/app/incidents") : pathname.startsWith(href));
  const open = overview?.incidents_by_status.open ?? 0;
  const llm = health ? health.llm.reachable && health.llm.model_available : null;

  // Children render immediately (their own skeletons cover loading); a missing or expired
  // token redirects to /login from the effect above or from api() on the first 401.
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-60 flex-none flex-col border-r border-line bg-surface/50 px-3 py-4 md:flex">
        <Link href="/app" className="rounded-lg px-2.5 py-2 transition-colors hover:bg-raised/60">
          <Logo />
        </Link>
        <nav aria-label="Main" className="mt-6">
          {NAV.map((g) => (
            <div key={g.group} className="mb-5">
              <p className="px-3 pb-1.5 text-[11px] font-medium text-faint">{g.group}</p>
              {g.items.map((n) => {
                const on = active(n.href);
                return (
                  <Link
                    key={n.href}
                    href={n.href}
                    aria-current={on ? "page" : undefined}
                    className={clsx("relative flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors", on ? "bg-raised text-fg" : "text-muted hover:bg-raised/50 hover:text-fg")}
                  >
                    {on && <motion.span layoutId="nav-bar" className="absolute inset-y-1.5 left-0 w-[2px] rounded-full bg-signal" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
                    <n.icon className={clsx("h-4 w-4", on ? "text-signal" : "text-faint")} />
                    <span className="flex-1">{n.label}</span>
                    {n.badge && open > 0 && (
                      <span className="rounded-full bg-ember/15 px-1.5 font-mono text-[11px] leading-5 text-ember">
                        {open}
                        <span className="sr-only"> open incidents</span>
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="mt-auto">
          <div className="space-y-1.5 px-3 pb-4 text-xs text-faint">
            <div className="flex items-center gap-2">
              <Pulse tone={health ? (health.model.loaded ? "signal" : "ember") : "faint"} />
              {health ? (health.model.loaded ? `Model ready · ${health.model.templates} templates` : "Model unavailable") : "Checking model…"}
            </div>
            <div className="flex items-center gap-2">
              <Pulse tone={llm == null ? "faint" : llm ? "signal" : "amber"} />
              {llm == null ? "Checking briefs…" : llm ? "Briefs · local LLM" : "Briefs · rule-based"}
            </div>
          </div>
          <div className="flex items-center gap-3 border-t border-line px-2 pt-4">
            <div className="grid h-8 w-8 flex-none place-items-center rounded-md bg-pine text-sm font-semibold text-signal" aria-hidden>
              {user?.name.slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1 text-sm">
              {user ? (
                <>
                  <div className="truncate">{user.name}</div>
                  <div className="truncate text-xs text-faint">{user.email}</div>
                </>
              ) : (
                <div className="skeleton h-8 w-full" />
              )}
            </div>
            <button
              aria-label="Sign out"
              title="Sign out"
              onClick={() => {
                token.clear();
                router.push("/login");
              }}
              className="rounded-md p-1.5 text-faint transition-colors hover:bg-raised hover:text-fg"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-4 border-b border-line bg-ink/90 px-5 backdrop-blur md:hidden">
          <Logo />
          <nav aria-label="Main" className="ml-auto flex gap-1">
            {FLAT.map((n) => (
              <Link key={n.href} href={n.href} aria-label={n.label} aria-current={active(n.href) ? "page" : undefined} className={clsx("relative rounded-md p-2.5", active(n.href) ? "bg-raised text-signal" : "text-faint")}>
                <n.icon className="h-4 w-4" />
                {n.badge && open > 0 && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-ember" />}
              </Link>
            ))}
          </nav>
        </header>
        {user?.demo && (
          <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line bg-pine/40 px-5 py-2.5 text-sm md:px-10">
            <span>
              <span className="font-medium text-fg">You&apos;re in a live demo.</span>{" "}
              <span className="text-muted">Everything works for the next 12 hours, then this workspace is cleared.</span>
            </span>
            <Link href="/signup" className="ml-auto font-medium text-signal underline-offset-4 hover:underline">
              Create an account to analyse your own logs
            </Link>
          </div>
        )}
        {/* Enter-only transition. An exit wrapper (AnimatePresence mode="wait") would render the next
            page inside the outgoing one, then remount it, losing state set in the first second. */}
        <motion.main
          key={pathname}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
          className="mx-auto max-w-[1200px] px-5 py-7 md:px-10 md:py-9"
        >
          {children}
        </motion.main>
      </div>
    </div>
  );
}

export type Crumb = { href: string; label: string };

export function PageHeader({ crumbs, title, meta, children }: { crumbs?: Crumb[]; title: React.ReactNode; meta?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="mb-7">
      {crumbs && (
        <nav aria-label="Breadcrumb" className="mb-3 flex min-w-0 items-center gap-1.5 text-sm text-faint">
          {crumbs.map((c, i) => (
            <Fragment key={c.href}>
              {i > 0 && <ChevronRight className="h-3.5 w-3.5 flex-none" aria-hidden />}
              <Link href={c.href} className="max-w-[18rem] truncate transition-colors hover:text-fg">
                {c.label}
              </Link>
            </Fragment>
          ))}
        </nav>
      )}
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold tracking-tight text-balance [overflow-wrap:anywhere]">{title}</h1>
          {meta && <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">{meta}</div>}
        </div>
        {children && <div className="flex flex-wrap items-center gap-2.5">{children}</div>}
      </div>
    </div>
  );
}

export function ErrorState({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div role="alert" className="card flex items-center gap-4 border-ember/30 p-5 text-sm">
      <span className="text-ember">{message}</span>
      {retry && (
        <button onClick={retry} className="ml-auto rounded-lg border border-line px-3 py-1.5 text-muted hover:text-fg">
          Retry
        </button>
      )}
    </div>
  );
}

export function SeverityBadge({ severity }: { severity: "high" | "medium" | "low" }) {
  const cls = { high: "text-ember bg-ember/10 ring-ember/25", medium: "text-amber bg-amber/10 ring-amber/25", low: "text-signal bg-signal/[0.07] ring-signal/20" }[severity];
  const dot = { high: "bg-ember", medium: "bg-amber", low: "bg-signal" }[severity];
  return (
    <span className={clsx("inline-flex min-w-[4.5rem] flex-none items-center gap-1.5 rounded-md px-2 py-0.5 text-xs capitalize ring-1", cls)}>
      <span className={clsx("h-1.5 w-1.5 rounded-full", dot)} aria-hidden />
      <span>{severity}</span>
    </span>
  );
}
