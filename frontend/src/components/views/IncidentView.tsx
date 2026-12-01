"use client";

import { useParams } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { animate, stagger } from "animejs";
import { useRef, useState } from "react";
import { Bot, Check, Loader2, RefreshCw, X } from "lucide-react";
import clsx from "clsx";
import { toast } from "sonner";
import { useAnime } from "@/lib/anime";
import AITextLoading from "../kokonutui/ai-text-loading";
import { FluidTabs } from "../watermelon/fluid-tabs";
import { api, type Brief, type Incident, type IncidentDetail, type Session } from "@/lib/api";
import { ErrorState, PageHeader, SeverityBadge, useApi } from "../AppShell";
import { Template, fmtLogTime, splitTemplate } from "../product";

function Sequence({ session, dictionary }: { session: Session; dictionary: Record<string, string> }) {
  const flagged = new Map(session.flags.filter((f) => f.pos != null).map((f) => [f.pos as number, f]));
  const countFlags = new Set(session.flags.filter((f) => f.kind === "count").map((f) => f.event));
  const [hover, setHover] = useState<number | null>(null);
  const tokens = [...session.events, ...(session.events.length === session.n_events ? ["END"] : [])];
  const root = useRef<HTMLDivElement>(null);
  // anime.js: tokens stagger in left to right, then each flagged step pulses twice.
  useAnime(
    root,
    () => {
      const n = tokens.length;
      animate(".tok", { opacity: [0, 1], y: [8, 0], scale: [0.85, 1], delay: stagger(Math.min(25, 1200 / Math.max(n, 1))), duration: 360, ease: "outQuad" });
      animate(".tok-flag", {
        scale: [1, 1.18, 1],
        boxShadow: ["0 0 0 0 rgba(217,112,46,0)", "0 0 0 4px rgba(217,112,46,0.45)", "0 0 0 1px rgba(217,112,46,0.6)"],
        delay: Math.min(n * 25, 1200) + 150,
        duration: 700,
        loop: 1,
        ease: "inOutSine",
      });
    },
    [session.key],
  );
  return (
    <div>
      <div ref={root} className="flex flex-wrap gap-1.5">
        {tokens.map((e, i) => {
          const f = flagged.get(i);
          return (
            <button
              key={`${session.key}-${i}`}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(i)}
              className={clsx(
                "tok rounded-md px-2 py-1 font-mono text-xs",
                f ? "tok-flag bg-ember/20 text-ember ring-1 ring-ember/60" : countFlags.has(e) ? "bg-amber/15 text-amber ring-1 ring-amber/40" : "bg-raised text-muted hover:text-fg",
              )}
            >
              {e}
            </button>
          );
        })}
      </div>
      <div className="mt-3 h-10 font-mono text-xs text-muted">
        <AnimatePresence mode="wait">
          {hover != null && (
            <motion.div key={hover} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              <span className="text-faint">step {hover + 1} · {tokens[hover]}:</span> {dictionary[tokens[hover]] ?? "?"}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div className="space-y-4">
        {session.flags.map((f, i) => (
          <motion.div key={i} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.3 + i * 0.1 }} className="rounded-lg border border-line bg-ink/60 p-4 text-sm">
            {f.kind === "order" ? (
              <>
                <div>
                  Step {(f.pos ?? 0) + 1}: saw <span className="font-mono text-ember">{f.event}</span>{" "}
                  <span className="text-faint">(−ln p = {f.nll?.toFixed(2)})</span>
                </div>
                <div className="mt-1 truncate text-xs text-muted">{dictionary[f.event] && <Template text={dictionary[f.event]} showSource />}</div>
                <div className="mt-3 space-y-1.5">
                  {f.expected.map((x, j) => (
                    <div key={x.event} className="flex items-center gap-3 font-mono text-xs">
                      <span className="w-10 text-signal">{x.event}</span>
                      <div className="h-1.5 flex-1 overflow-clip rounded-full bg-raised">
                        <motion.div initial={{ width: 0 }} animate={{ width: `${Math.max(x.p * 100, 1)}%` }} transition={{ delay: 0.5 + j * 0.1, duration: 0.9 }} className="h-full rounded-full bg-signal" />
                      </div>
                      <span className="w-14 text-right text-muted">p {x.p.toFixed(3)}</span>
                    </div>
                  ))}
                </div>
                <div className="mt-1 text-xs text-faint">what the sequence model expected at this step</div>
              </>
            ) : (
              <div>
                Count deviation on <span className="font-mono text-amber">{f.event}</span>: {f.residual && f.residual > 0 ? "more" : "fewer"} occurrences than normal
                sessions explain <span className="text-faint">(PCA residual {f.residual?.toFixed(2)})</span>
                <div className="mt-1 truncate font-mono text-xs text-faint">{dictionary[f.event]}</div>
              </div>
            )}
          </motion.div>
        ))}
      </div>
    </div>
  );
}

function BriefPanel({ incident, onBrief }: { incident: IncidentDetail; onBrief: (b: Brief) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const b = incident.brief;
  async function generate() {
    setBusy(true);
    setError(null);
    try {
      const brief = await api<Brief>(`/api/incidents/${incident.id}/brief`, { method: "POST" });
      onBrief(brief);
      if (brief.source.startsWith("llm")) toast.success("Brief drafted and every citation checked");
      else toast.message("Showing the rule-based brief", { description: brief.note });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
      toast.error("Couldn't generate a brief");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="panel relative overflow-clip p-5">
      <div className="relative flex items-center gap-2.5">
        <Bot className="h-4 w-4 text-faint" aria-hidden />
        <h3 className="text-sm font-medium">Incident brief</h3>
        <button onClick={generate} disabled={busy} className="ml-auto flex items-center gap-2 rounded-md border border-line bg-raised px-3 py-1.5 text-sm text-fg hover:border-faint disabled:opacity-60">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          {b ? "Regenerate" : "Generate"}
        </button>
      </div>
      {error && <p role="alert" className="relative mt-4 text-sm text-ember">{error}</p>}
      {busy && (
        <div className="relative mt-5 space-y-2">
          <AITextLoading
            texts={["Reading the session…", "Comparing with normal order…", "Drafting the brief…", "Checking every citation…"]}
            label="Generating incident brief"
            interval={1800}
            showElapsed
            className="text-sm text-muted"
          />
          <p className="pt-2 text-xs text-faint">Every template the brief cites is checked against this incident before it is shown.</p>
        </div>
      )}
      {!busy && !b && <p className="relative mt-3 text-sm leading-relaxed text-muted">Drafts a plain-language explanation of this incident with a self-hosted model or the built-in rule engine. Your logs are never sent to a third-party AI service.</p>}
      {!busy && b && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="relative mt-5 space-y-4 text-sm leading-relaxed">
          <p>{b.summary}</p>
          <div>
            <div className="text-xs uppercase tracking-wider text-faint">Likely cause</div>
            <p className="mt-1 text-muted">{b.likely_cause}</p>
          </div>
          <div>
            <div className="text-xs uppercase tracking-wider text-faint">Next checks</div>
            <ol className="mt-1 list-decimal space-y-1 pl-5 text-muted">
              {b.next_checks.map((c, i) => (
                <motion.li key={i} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.1 * i }}>{c}</motion.li>
              ))}
            </ol>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-3 text-xs">
            <span className="text-faint">cites</span>
            {b.cited_templates.map((c) => (
              <span key={c} className="rounded bg-raised px-1.5 py-0.5 font-mono text-muted">{c}</span>
            ))}
            <span className="ml-auto font-mono text-faint">{b.source}{b.latency_ms ? ` · ${(b.latency_ms / 1000).toFixed(1)}s` : ""}</span>
          </div>
          {b.note && <p className="text-xs text-amber">{b.note}</p>}
        </motion.div>
      )}
    </div>
  );
}

export function IncidentView() {
  const { id } = useParams<{ id: string }>();
  const { data: inc, error, reload, setData } = useApi<IncidentDetail>(`/api/incidents/${id}`);
  const [selected, setSelected] = useState(0);

  async function patch(body: Partial<Pick<Incident, "status" | "verdict">>) {
    try {
      const updated = await api<Incident>(`/api/incidents/${id}`, { method: "PATCH", body: JSON.stringify(body) });
      setData((d) => (d ? { ...d, ...updated } : d));
      window.dispatchEvent(new Event("tracewise:incidents-changed")); // sidebar count
      toast.success(body.verdict ? `Marked as ${body.verdict.replace("_", " ")}` : `Status set to ${body.status}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Update failed");
    }
  }

  if (error) return <ErrorState message={error} retry={reload} />;
  if (!inc) return <div className="skeleton h-96" />;
  const session = inc.sessions[selected];

  const { source } = splitTemplate(inc.title);
  const props: [string, React.ReactNode][] = [
    ["Severity", <SeverityBadge key="s" severity={inc.severity} />],
    ["Sessions", <span key="n" className="font-mono">{inc.session_count}</span>],
    ["Max score", <span key="m" className="font-mono">{inc.max_score.toFixed(2)}</span>],
    ["First seen", fmtLogTime(inc.first_seen)],
    ["Last seen", fmtLogTime(inc.last_seen)],
    ["Fingerprint", <span key="f" className="font-mono text-xs">{inc.fingerprint}</span>],
  ];

  return (
    <>
      <PageHeader
        crumbs={[
          { href: "/app", label: "Overview" },
          { href: `/app/analyses/${inc.analysis_id}`, label: inc.analysis_name },
        ]}
        title={<Template text={inc.title} className="leading-snug" />}
        meta={
          <>
            {source && <span className="font-mono text-xs text-faint">{source}</span>}
            <SeverityBadge severity={inc.severity} />
            <span>{inc.session_count} {inc.session_count === 1 ? "session" : "sessions"}</span>
            <span className="text-line" aria-hidden>/</span>
            <span className="capitalize">{inc.status}</span>
          </>
        }
      />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="panel min-w-0 overflow-clip" aria-labelledby="replay-title">
          <div className="panel-head">
            <h2 id="replay-title">Session replay</h2>
            <select
              aria-label="Session"
              value={selected}
              onChange={(e) => setSelected(Number(e.target.value))}
              className="ml-auto max-w-[60%] rounded-md border border-line bg-ink px-2.5 py-1.5 font-mono text-xs font-normal"
            >
              {inc.sessions.map((s, i) => (
                <option key={s.key} value={i}>
                  {s.key} · score {s.score.toFixed(2)}
                </option>
              ))}
            </select>
          </div>
          <div className="p-5">
            {session ? (
              <>
                <div className="mb-4 flex flex-wrap gap-x-5 gap-y-1 text-xs text-faint">
                  <span><span className="font-mono text-fg">{session.n_events}</span> events</span>
                  <span>sequence −ln p <span className="font-mono text-fg">{session.lstm_score.toFixed(2)}</span></span>
                  <span>count residual <span className="font-mono text-fg">{session.pca_score.toFixed(2)}</span></span>
                </div>
                <Sequence key={session.key} session={session} dictionary={inc.dictionary} />
              </>
            ) : (
              <p className="text-sm text-muted">No stored sessions for this incident.</p>
            )}
          </div>
        </section>

        <aside className="min-w-0 space-y-6">
          <section className="panel p-5" aria-label="Triage">
            <p className="mb-2 text-xs text-faint">Status</p>
            <FluidTabs
              label="Incident status"
              value={inc.status}
              onChange={(v) => patch({ status: v as Incident["status"] })}
              tabs={(["open", "acknowledged", "resolved"] as const).map((v) => ({ id: v, label: v }))}
            />
            <p className="mb-2 mt-5 text-xs text-faint">Verdict</p>
            <div className="grid grid-cols-2 gap-2">
              <motion.button whileTap={{ scale: 0.97 }} aria-pressed={inc.verdict === "true_positive"} onClick={() => patch({ verdict: "true_positive" })} className={clsx("flex items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm transition-colors", inc.verdict === "true_positive" ? "border-signal/50 bg-signal/10 text-signal" : "border-line text-muted hover:border-faint hover:text-fg")}>
                <Check className="h-4 w-4" aria-hidden /> Real incident
              </motion.button>
              <motion.button whileTap={{ scale: 0.97 }} aria-pressed={inc.verdict === "false_positive"} onClick={() => patch({ verdict: "false_positive" })} className={clsx("flex items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm transition-colors", inc.verdict === "false_positive" ? "border-ember/50 bg-ember/10 text-ember" : "border-line text-muted hover:border-faint hover:text-fg")}>
                <X className="h-4 w-4" aria-hidden /> False positive
              </motion.button>
            </div>
            <dl className="mt-5 space-y-2.5 border-t border-line pt-4 text-sm">
              {props.map(([k, v]) => (
                <div key={k} className="flex items-center justify-between gap-4">
                  <dt className="text-faint">{k}</dt>
                  <dd className="min-w-0 truncate text-right">{v}</dd>
                </div>
              ))}
            </dl>
          </section>
          <BriefPanel incident={inc} onBrief={(b) => setData((d) => (d ? { ...d, brief: b } : d))} />
        </aside>
      </div>
    </>
  );
}
