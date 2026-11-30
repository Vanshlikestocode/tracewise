"use client";

import { motion } from "motion/react";
import clsx from "clsx";
import { C, EChart } from "../charts/EChart";
import type { ModelCard } from "@/lib/api";
import { ErrorState, PageHeader, useApi } from "../AppShell";
import { AnimatedNumber, Reveal } from "../motion";

const LABELS: Record<string, string> = {
  tracewise_fused: "Tracewise (LSTM + PCA, conformal fusion)",
  deeplog_lstm: "Next-event LSTM with END token",
  pca_spe: "PCA residual (Xu et al. 2009)",
  isolation_forest: "Isolation Forest on counts",
  unseen_template_rule: "Rule: any unseen template",
  supervised_reference: "Supervised logistic regression (reference)",
};
const COLORS: Record<string, string> = { tracewise_fused: C.teal, deeplog_lstm: C.fg, pca_spe: C.sand };

export function ModelView() {
  const { data, error, reload } = useApi<ModelCard>("/api/model");
  if (error) return <ErrorState message={error} retry={reload} />;
  if (!data) return <div className="skeleton h-96" />;
  const { meta, results, pr_curves } = data;
  const fused = results.tracewise_fused;
  const prOption = {
    animationDuration: 1600,
    animationEasing: "cubicOut" as const,
    grid: { left: 44, right: 16, top: 16, bottom: 64 },
    tooltip: {
      trigger: "item",
      formatter: (p: { seriesName: string; value: [number, number] }) =>
        `${p.seriesName}<br/>recall <b>${p.value[0].toFixed(3)}</b> · precision <b>${p.value[1].toFixed(3)}</b>`,
    },
    legend: { bottom: 0, icon: "roundRect", itemWidth: 14, itemHeight: 3 },
    xAxis: { type: "value", min: 0, max: 1, name: "recall", nameLocation: "middle", nameGap: 26, nameTextStyle: { color: C.faint } },
    yAxis: { type: "value", min: 0, max: 1, name: "precision", nameTextStyle: { color: C.faint } },
    series: Object.entries(pr_curves).map(([k, pts]) => ({
      name: LABELS[k] ?? k,
      type: "line",
      showSymbol: false,
      emphasis: { focus: "series" },
      data: pts.map((p) => [p.recall, p.precision]),
      lineStyle: { width: k === "tracewise_fused" ? 2.5 : 1.5, color: COLORS[k] ?? C.muted },
      itemStyle: { color: COLORS[k] ?? C.muted },
      z: k === "tracewise_fused" ? 3 : 2,
    })),
  };

  return (
    <>
      <PageHeader eyebrow="Model card" title={<>What the model <span className="text-muted">actually</span> scores</>} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ["Test AUC-PR", fused.test_auc_pr ?? 0, 3],
          ["Test precision", fused.test.precision, 3],
          ["Test recall", fused.test.recall, 3],
          ["Test F1", fused.test.f1, 3],
        ].map(([l, v, d], i) => (
          <motion.div key={l as string} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }} className="card p-5">
            <div className="text-xs text-faint">{l}</div>
            <div className="mt-2 text-3xl font-semibold text-signal">
              <AnimatedNumber value={v as number} decimals={d as number} />
            </div>
          </motion.div>
        ))}
      </div>
      <p className="mt-3 text-sm text-muted">
        {meta.dataset} · {meta.n_templates} templates · trained on {meta.train_normal_sessions.toLocaleString()} normal sessions ·
        tested on {meta.splits.test.sessions.toLocaleString()} later sessions ({(meta.splits.test.anomaly_rate * 100).toFixed(2)}% anomalous)
      </p>

      <Reveal className="card mt-8 p-6">
        <h3 className="text-sm font-medium">Precision-recall on the held-out test period</h3>
        <div className="mt-4">
          <EChart option={prOption} height={340} label="Precision-recall curves for the fused detector and its baselines" />
        </div>
      </Reveal>

      <Reveal className="card mt-8 overflow-x-auto">
        <table className="w-full whitespace-nowrap text-sm">
          <thead className="text-left text-xs text-faint">
            <tr className="border-b border-line">
              <th className="px-5 py-3 font-normal">Detector</th>
              <th className="px-3 py-3 text-right font-normal">AUC-PR</th>
              <th className="px-3 py-3 text-right font-normal">Precision</th>
              <th className="px-3 py-3 text-right font-normal">Recall</th>
              <th className="px-3 py-3 text-right font-normal">F1</th>
              <th className="px-5 py-3 text-right font-normal">TP / FP / FN</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(results).map(([k, r]) => (
              <tr key={k} className={clsx("border-b border-line/60 last:border-0", k === "tracewise_fused" && "bg-signal/5")}>
                <td className="px-5 py-3">
                  <div className={clsx(k === "tracewise_fused" && "text-signal")}>{LABELS[k] ?? k}</div>
                  {r.note && <div className="max-w-sm whitespace-normal text-xs text-faint">{r.note}</div>}
                </td>
                <td className="px-3 py-3 text-right font-mono">{r.test_auc_pr?.toFixed(3) ?? "—"}</td>
                <td className="px-3 py-3 text-right font-mono">{r.test.precision.toFixed(3)}</td>
                <td className="px-3 py-3 text-right font-mono">{r.test.recall.toFixed(3)}</td>
                <td className="px-3 py-3 text-right font-mono">{r.test.f1.toFixed(3)}</td>
                <td className="px-5 py-3 text-right font-mono text-muted">{r.test.tp} / {r.test.fp} / {r.test.fn}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Reveal>

      <Reveal className="mt-8 grid gap-4 md:grid-cols-2">
        <div className="card p-6 text-sm leading-relaxed text-muted">
          <h3 className="mb-2 font-medium text-fg">Protocol</h3>
          Templates are mined on the first 60% of log lines only. Sessions are ordered by first appearance: 50% train (normal
          sessions only), 10% validation, 40% test. Half of the validation normals calibrate the conformal p-values, and the rest of
          validation picks the threshold, which is then frozen for test.
        </div>
        <div className="card p-6 text-sm leading-relaxed text-muted">
          <h3 className="mb-2 font-medium text-fg">Known limits</h3>
          The threshold tuned on validation (1.7% anomalous) transfers imperfectly to test (2.5%), so F1 trails the PCA baseline even
          though ranking (AUC-PR) is clearly better. Sessions ending in a rare template that also appears in some normal training
          sessions (E33) are the main misses. The model is trained on HDFS only.
        </div>
      </Reveal>
    </>
  );
}
