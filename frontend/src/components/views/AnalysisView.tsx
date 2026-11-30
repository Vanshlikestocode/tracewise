"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ChevronRight } from "lucide-react";
import clsx from "clsx";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { AnalysisDetail, Severity } from "@/lib/api";
import { ErrorState, PageHeader, SeverityBadge, useApi } from "../AppShell";
import { AnimatedNumber } from "../motion";

const tooltipStyle = {
  contentStyle: { background: "#131d24", border: "1px solid #213139", borderRadius: 12, fontSize: 12 },
  labelStyle: { color: "#a3b2b0" },
};

function Processing({ status }: { status: string }) {
  const steps = ["Parsing lines into templates", "Grouping events by session", "Scoring sequences and counts", "Clustering incidents"];
  const [i, setI] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setI((x) => (x + 1) % steps.length), 900);
    return () => clearInterval(id);
  }, [steps.length]);
  return (
    <div className="card grid place-items-center py-24">
      <div className="relative h-28 w-28">
        {[0, 1, 2].map((r) => (
          <motion.div
            key={r}
            className="absolute inset-0 rounded-full border border-signal/40"
            style={{ scale: 1 - r * 0.22 }}
            animate={{ rotate: r % 2 ? -360 : 360, borderTopColor: ["rgba(127,179,184,1)", "rgba(234,220,200,1)", "rgba(127,179,184,1)"] }}
            transition={{ duration: 2.4 + r, repeat: Infinity, ease: "linear" }}
          />
        ))}
        <div className="absolute inset-0 grid place-items-center font-mono text-xs text-signal">{status}</div>
      </div>
      <AnimatePresence mode="wait">
        <motion.p key={i} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} className="mt-8 text-muted">
          {steps[i]}…
        </motion.p>
      </AnimatePresence>
    </div>
  );
}

export function AnalysisView() {
  const { id } = useParams<{ id: string }>();
  const { data: a, error, reload } = useApi<AnalysisDetail>(`/api/analyses/${id}`);
  const [sev, setSev] = useState<Severity | "all">("all");

  const busy = a && (a.status === "queued" || a.status === "running");
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(reload, 800);
    return () => clearInterval(t);
  }, [busy, reload]);

  const timeline = useMemo(() => {
    // Bucket to ~120 points so long logs stay readable.
    const t = a?.timeline ?? [];
    const step = Math.max(1, Math.ceil(t.length / 120));
    const out: { minute: string; lines: number; anomalies: number }[] = [];
    for (let i = 0; i < t.length; i += step) {
      const chunk = t.slice(i, i + step);
      out.push({ minute: chunk[0].minute.slice(5).replace("T", " "), lines: chunk.reduce((s, c) => s + c.lines, 0), anomalies: chunk.reduce((s, c) => s + c.anomalies, 0) });
    }
    return out;
  }, [a?.timeline]);

  if (error) return <ErrorState message={error} retry={reload} />;
  if (!a) return <div className="skeleton h-96" />;

  const back = (
    <Link href="/app" className="mb-6 inline-flex items-center gap-2 text-sm text-muted hover:text-fg">
      <ArrowLeft className="h-4 w-4" /> All analyses
    </Link>
  );
  if (busy) return (<>{back}<PageHeader eyebrow={`Analysis #${a.id}`} title={a.name} /><Processing status={a.status} /></>);
  if (a.status === "failed") return (<>{back}<PageHeader eyebrow={`Analysis #${a.id}`} title={a.name} /><ErrorState message={a.error ?? "Analysis failed"} /></>);

  const s = a.summary!;
  const incidents = a.incidents.filter((i) => sev === "all" || i.severity === sev);
  const thr = s.threshold;
  const maxFlag = Math.max(1, ...a.templates.map((t) => t.flagged));

  return (
    <>
      {back}
      <PageHeader eyebrow={`Analysis #${a.id} · ${s.start?.replace("T", " ") ?? "no timestamps"} → ${s.end?.replace("T", " ") ?? ""}`} title={a.name} />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        {[
          ["Lines", s.lines],
          ["Sessions", s.sessions],
          ["Anomalous", s.anomalous_sessions],
          ["Incidents", s.incidents],
          ["Unseen lines", s.unseen_lines],
        ].map(([label, v], i) => (
          <motion.div key={label} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }} className="card p-4">
            <div className="text-xs text-faint">{label}</div>
            <div className={clsx("mt-1.5 text-2xl font-semibold", (label === "Anomalous" || label === "Incidents") && Number(v) > 0 && "text-ember")}>
              <AnimatedNumber value={Number(v)} />
            </div>
          </motion.div>
        ))}
      </div>
      <p className="mt-3 text-xs text-faint">
        Processed in {s.processing_ms} ms · alert threshold −ln p &gt; {thr.toFixed(2)} (a session rarer than about 1 in {Math.round(Math.exp(thr)).toLocaleString()} normal ones)
      </p>

      <div className="mt-8 grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }} className="card p-5">
          <h3 className="text-sm font-medium">Volume and anomalous sessions over time</h3>
          <div className="mt-4 h-60">
            {timeline.length ? (
              <ResponsiveContainer>
                <AreaChart data={timeline}>
                  <defs>
                    <linearGradient id="gl" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0" stopColor="#7fb3b8" stopOpacity={0.35} />
                      <stop offset="1" stopColor="#7fb3b8" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="ga" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0" stopColor="#d9702e" stopOpacity={0.6} />
                      <stop offset="1" stopColor="#d9702e" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="#213139" vertical={false} />
                  <XAxis dataKey="minute" stroke="#667a7c" fontSize={11} tickLine={false} minTickGap={40} />
                  <YAxis yAxisId="l" stroke="#667a7c" fontSize={11} tickLine={false} axisLine={false} width={44} />
                  <YAxis yAxisId="a" orientation="right" stroke="#d9702e" fontSize={11} tickLine={false} axisLine={false} width={28} allowDecimals={false} />
                  <Tooltip {...tooltipStyle} />
                  <Area yAxisId="l" type="monotone" dataKey="lines" stroke="#7fb3b8" fill="url(#gl)" strokeWidth={1.5} animationDuration={1400} />
                  <Area yAxisId="a" type="stepAfter" dataKey="anomalies" stroke="#d9702e" fill="url(#ga)" strokeWidth={1.5} animationDuration={1800} />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="grid h-full place-items-center text-sm text-faint">No timestamps found in this log.</div>
            )}
          </div>
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.22 }} className="card p-5">
          <h3 className="text-sm font-medium">Session score distribution</h3>
          <div className="mt-4 h-60">
            <ResponsiveContainer>
              <BarChart data={a.score_histogram}>
                <CartesianGrid stroke="#213139" vertical={false} />
                <XAxis dataKey="from" stroke="#667a7c" fontSize={11} tickLine={false} />
                <YAxis scale="log" domain={[0.8, "auto"]} allowDataOverflow stroke="#667a7c" fontSize={11} tickLine={false} axisLine={false} width={40} />
                <Tooltip {...tooltipStyle} formatter={(v) => [v, "sessions"]} labelFormatter={(l) => `score ≥ ${l}`} />
                <ReferenceLine x={a.score_histogram.find((h) => h.above_threshold)?.from} stroke="#d9702e" strokeDasharray="4 4" />
                <Bar dataKey="count" radius={[4, 4, 0, 0]} animationDuration={1200}>
                  {a.score_histogram.map((h, i) => (
                    <Cell key={i} fill={h.above_threshold ? "#d9702e" : "#2e6f73"} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 text-xs text-faint">Log scale. Orange bars are past the alert threshold.</p>
        </motion.div>
      </div>

      <div className="mt-10 flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-medium">Incidents</h2>
        <div className="ml-auto flex rounded-md border border-line bg-surface p-1 text-sm">
          {(["all", "high", "medium", "low"] as const).map((k) => (
            <button key={k} onClick={() => setSev(k)} className="relative rounded-lg px-3 py-1.5 capitalize">
              {sev === k && <motion.span layoutId="sev-pill" className="absolute inset-0 rounded-lg bg-raised" />}
              <span className={clsx("relative", sev === k ? "text-fg" : "text-muted")}>{k}</span>
            </button>
          ))}
        </div>
      </div>
      {a.incidents.length === 0 ? (
        <div className="card mt-4 p-10 text-center">
          <p className="font-display text-2xl">No incidents</p>
          <p className="mt-2 text-sm text-muted">Every session stayed under the alert threshold.</p>
        </div>
      ) : (
        <motion.ul layout className="mt-4 space-y-2.5">
          <AnimatePresence mode="popLayout">
            {incidents.map((inc, i) => (
              <motion.li key={inc.id} layout initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0, transition: { delay: i * 0.03 } }} exit={{ opacity: 0, scale: 0.97 }}>
                <Link href={`/app/incidents/${inc.id}`} className="card group flex items-center gap-4 p-4 transition-colors hover:border-faint/60">
                  <SeverityBadge severity={inc.severity} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-[13px]">{inc.title}</div>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {inc.signature.map((e) => (
                        <span key={e} className="rounded bg-ember/10 px-1.5 py-0.5 font-mono text-[11px] text-ember">{e}</span>
                      ))}
                      <span className="text-xs text-faint">· {inc.status}{inc.verdict ? ` · ${inc.verdict.replace("_", " ")}` : ""}</span>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono">{inc.session_count}</div>
                    <div className="text-xs text-faint">sessions</div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-faint transition-transform group-hover:translate-x-1 group-hover:text-signal" />
                </Link>
              </motion.li>
            ))}
          </AnimatePresence>
        </motion.ul>
      )}

      <h2 className="mt-12 mb-4 text-lg font-medium">Templates</h2>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-faint">
            <tr className="border-b border-line">
              <th className="px-4 py-3 font-normal">ID</th>
              <th className="px-4 py-3 font-normal">Template</th>
              <th className="px-4 py-3 text-right font-normal">Lines</th>
              <th className="px-4 py-3 font-normal">Flagged in anomalous sessions</th>
            </tr>
          </thead>
          <tbody>
            {a.templates.slice(0, 25).map((t) => (
              <tr key={t.id} className="border-b border-line/60 last:border-0 hover:bg-raised/50">
                <td className={clsx("px-4 py-2.5 font-mono", t.id.startsWith("N") ? "text-ember" : "text-muted")}>{t.id}</td>
                <td className="max-w-xl truncate px-4 py-2.5 font-mono text-[12px]" title={t.template}>{t.template}</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums">{t.count.toLocaleString()}</td>
                <td className="px-4 py-2.5">
                  {t.flagged > 0 && (
                    <div className="flex items-center gap-2">
                      <motion.div initial={{ width: 0 }} animate={{ width: `${(t.flagged / maxFlag) * 120}px` }} transition={{ duration: 0.9 }} className="h-1.5 rounded-full bg-ember" />
                      <span className="font-mono text-xs text-ember">{t.flagged}</span>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
