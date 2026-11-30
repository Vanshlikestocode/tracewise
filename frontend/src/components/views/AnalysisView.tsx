"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { animate, stagger } from "animejs";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronRight } from "lucide-react";
import clsx from "clsx";
import { C, EChart } from "../charts/EChart";
import type { AnalysisDetail, Severity } from "@/lib/api";
import { ErrorState, PageHeader, SeverityBadge, useApi } from "../AppShell";
import { AnimatedNumber } from "../motion";
import { useAnime } from "@/lib/anime";
import { FluidTabs } from "../watermelon/fluid-tabs";

function Processing({ status }: { status: string }) {
  const steps = ["Parsing lines into templates", "Grouping events by session", "Scoring sequences and counts", "Clustering incidents"];
  const [i, setI] = useState(0);
  const rings = useRef<HTMLDivElement>(null);
  // anime.js: three counter-rotating rings with staggered speeds.
  useAnime(
    rings,
    () => {
      animate(".ring-cw", { rotate: 360, duration: stagger(1800, { start: 2400 }), ease: "linear", loop: true });
      animate(".ring-ccw", { rotate: -360, duration: 3300, ease: "linear", loop: true });
    },
    [],
  );
  useEffect(() => {
    const id = setInterval(() => setI((x) => (x + 1) % steps.length), 900);
    return () => clearInterval(id);
  }, [steps.length]);
  return (
    <div className="card grid place-items-center py-24">
      <div ref={rings} className="relative h-28 w-28">
        {[0, 1, 2].map((r) => (
          <div
            key={r}
            className={clsx("absolute rounded-full border border-deep border-t-signal", r % 2 ? "ring-ccw" : "ring-cw")}
            style={{ inset: `${r * 14}px` }}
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
    const step = Math.max(1, Math.ceil(t.length / 600)); // zoomable chart: keep minute resolution for normal logs
    const out: { minute: string; lines: number; anomalies: number }[] = [];
    for (let i = 0; i < t.length; i += step) {
      const chunk = t.slice(i, i + step);
      out.push({ minute: chunk[0].minute.slice(5).replace("T", " "), lines: chunk.reduce((s, c) => s + c.lines, 0), anomalies: chunk.reduce((s, c) => s + c.anomalies, 0) });
    }
    return out;
  }, [a?.timeline]);

  const timelineOption = useMemo(
    () => ({
      animationDuration: 1400,
      animationEasing: "cubicOut" as const,
      grid: { left: 44, right: 36, top: 14, bottom: 56 },
      tooltip: { trigger: "axis" },
      xAxis: { type: "category", boundaryGap: false, data: timeline.map((t) => t.minute), axisLabel: { hideOverlap: true } },
      yAxis: [
        { type: "value", minInterval: 1 },
        { type: "value", minInterval: 1, position: "right", splitLine: { show: false }, axisLabel: { color: C.orange } },
      ],
      dataZoom: [
        { type: "inside" },
        {
          type: "slider",
          height: 18,
          bottom: 8,
          borderColor: C.line,
          backgroundColor: "transparent",
          fillerColor: "rgba(46,111,115,0.35)",
          handleStyle: { color: C.teal, borderColor: C.teal },
          moveHandleStyle: { color: C.deep },
          textStyle: { color: C.faint },
          dataBackground: { lineStyle: { color: C.deep }, areaStyle: { color: C.pine } },
        },
      ],
      series: [
        {
          name: "Log lines",
          type: "line",
          smooth: true,
          showSymbol: false,
          data: timeline.map((t) => t.lines),
          lineStyle: { width: 1.5, color: C.teal },
          areaStyle: { color: C.teal, opacity: 0.1 },
        },
        {
          name: "Anomalous sessions",
          type: "bar",
          yAxisIndex: 1,
          barMaxWidth: 6,
          data: timeline.map((t) => t.anomalies),
          itemStyle: { color: C.orange, borderRadius: [2, 2, 0, 0] },
        },
      ],
    }),
    [timeline],
  );

  const histogramOption = useMemo(() => {
    const h = a?.score_histogram ?? [];
    const cut = h.findIndex((b) => b.above_threshold);
    return {
      animationDuration: 1200,
      animationEasing: "cubicOut" as const,
      grid: { left: 40, right: 12, top: 14, bottom: 28 },
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (p: { dataIndex: number }[]) => `score ≥ ${h[p[0].dataIndex].from}<br/><b>${h[p[0].dataIndex].count}</b> sessions`,
      },
      xAxis: { type: "category", data: h.map((b) => b.from) },
      yAxis: { type: "log", logBase: 10, min: 1 },
      series: [
        {
          type: "bar",
          barCategoryGap: "18%",
          // log axes cannot show 0: empty bins are left blank
          data: h.map((b) => ({ value: b.count || "-", itemStyle: { color: b.above_threshold ? C.orange : C.deep, borderRadius: [2, 2, 0, 0] } })),
          markLine:
            cut >= 0
              ? { symbol: "none", silent: true, label: { show: false }, lineStyle: { color: C.orange, type: "dashed" }, data: [{ xAxis: cut }] }
              : undefined,
        },
      ],
    };
  }, [a?.score_histogram]);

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
          <div className="mt-4">
            {timeline.length ? (
              <EChart option={timelineOption} height={260} label="Log lines per minute with anomalous sessions overlaid" />
            ) : (
              <div className="grid h-60 place-items-center text-sm text-faint">No timestamps found in this log.</div>
            )}
          </div>
          <p className="mt-1 text-xs text-faint">Scroll or drag the slider to zoom into a time range.</p>
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.22 }} className="card p-5">
          <h3 className="text-sm font-medium">Session score distribution</h3>
          <div className="mt-4">
            <EChart option={histogramOption} height={260} label="Histogram of session anomaly scores with the alert threshold marked" />
          </div>
          <p className="mt-1 text-xs text-faint">Log scale. Orange bars are past the alert threshold.</p>
        </motion.div>
      </div>

      <div className="mt-10 flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-medium">Incidents</h2>
        <FluidTabs
          className="ml-auto"
          label="Filter incidents by severity"
          value={sev}
          onChange={(v) => setSev(v as Severity | "all")}
          tabs={(["all", "high", "medium", "low"] as const).map((k) => ({ id: k, label: k }))}
        />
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
