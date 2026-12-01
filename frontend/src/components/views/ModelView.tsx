"use client";

import clsx from "clsx";
import { C, EChart } from "../charts/EChart";
import type { ModelCard } from "@/lib/api";
import { ErrorState, PageHeader, useApi } from "../AppShell";
import { Reveal } from "../motion";
import { StatStrip } from "../product";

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
      <PageHeader
        title="Model card"
        meta={
          <>
            <span>Trained on {meta.train_normal_sessions.toLocaleString()} normal sessions</span>
            <span className="text-line" aria-hidden>/</span>
            <span>Tested on {meta.splits.test.sessions.toLocaleString()} later sessions ({(meta.splits.test.anomaly_rate * 100).toFixed(2)}% anomalous)</span>
          </>
        }
      />
      <StatStrip
        stats={[
          { label: "Test AUC-PR", value: fused.test_auc_pr ?? 0, decimals: 3, tone: "text-signal", sub: "ranking quality, no labels used" },
          { label: "Test precision", value: fused.test.precision, decimals: 3 },
          { label: "Test recall", value: fused.test.recall, decimals: 3 },
          { label: "Test F1", value: fused.test.f1, decimals: 3 },
          { label: "Event templates", value: meta.n_templates },
        ]}
      />
      <p className="mt-3 text-xs text-faint">Data: {meta.dataset}.</p>

      <Reveal className="panel mt-6 overflow-clip">
        <h3 className="panel-head">Precision-recall on the held-out test period</h3>
        <div className="p-5">
          <EChart option={prOption} height={340} label="Precision-recall curves for the fused detector and its baselines" />
        </div>
      </Reveal>

      <Reveal className="panel mt-6 overflow-x-auto">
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

      <Reveal className="mt-6 grid gap-6 md:grid-cols-2">
        <div className="panel p-5 text-sm leading-relaxed text-muted">
          <h3 className="mb-2 font-medium text-fg">Protocol</h3>
          Templates are mined on the first 60% of log lines only. Sessions are ordered by first appearance: 50% train (normal
          sessions only), 10% validation, 40% test. Half of the validation normals calibrate the conformal p-values, and the rest of
          validation picks the threshold, which is then frozen for test.
        </div>
        <div className="panel p-5 text-sm leading-relaxed text-muted">
          <h3 className="mb-2 font-medium text-fg">Known limits</h3>
          The threshold tuned on validation (1.7% anomalous) transfers imperfectly to test (2.5%), so F1 trails the PCA baseline even
          though ranking (AUC-PR) is clearly better. Sessions ending in a rare template that also appears in some normal training
          sessions (E33) are the main misses. The model is trained on HDFS only.
        </div>
      </Reveal>
    </>
  );
}
