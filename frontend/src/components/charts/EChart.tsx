"use client";

// Apache ECharts, tree-shaken: only the chart types and components Tracewise draws are registered.
import ReactEChartsCore from "echarts-for-react/lib/core";
import { BarChart, LineChart } from "echarts/charts";
import {
  DataZoomComponent,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  TooltipComponent,
} from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import type { EChartsCoreOption } from "echarts/core";

echarts.use([LineChart, BarChart, GridComponent, TooltipComponent, LegendComponent, MarkLineComponent, DataZoomComponent, CanvasRenderer]);

/** Teal-ink palette. Teal = healthy/normal, burnt orange = anomaly, cream = text. */
export const C = {
  ink: "#0a0f14",
  raised: "#131d24",
  line: "#213139",
  fg: "#eadcc8",
  muted: "#a3b2b0",
  faint: "#667a7c",
  teal: "#7fb3b8",
  deep: "#2e6f73",
  pine: "#0f3d3e",
  orange: "#d9702e",
  sand: "#c9a66b",
};

const FONT = "IBM Plex Sans, system-ui, sans-serif";
const MONO = "IBM Plex Mono, ui-monospace, monospace";

echarts.registerTheme("tracewise", {
  color: [C.teal, C.orange, C.sand, C.fg],
  backgroundColor: "transparent",
  textStyle: { fontFamily: FONT, color: C.muted },
  axisPointer: { lineStyle: { color: C.faint } },
  categoryAxis: {
    axisLine: { lineStyle: { color: C.line } },
    axisTick: { show: false },
    axisLabel: { color: C.faint, fontFamily: MONO, fontSize: 11 },
    splitLine: { show: false },
  },
  valueAxis: {
    axisLine: { show: false },
    axisLabel: { color: C.faint, fontFamily: MONO, fontSize: 11 },
    splitLine: { lineStyle: { color: C.line } },
  },
  logAxis: {
    axisLine: { show: false },
    axisLabel: { color: C.faint, fontFamily: MONO, fontSize: 11 },
    splitLine: { lineStyle: { color: C.line } },
  },
  legend: { textStyle: { color: C.muted, fontFamily: FONT } },
  tooltip: {
    backgroundColor: C.raised,
    borderColor: C.line,
    borderWidth: 1,
    textStyle: { color: C.fg, fontFamily: FONT, fontSize: 12 },
    extraCssText: "border-radius:6px;box-shadow:none;",
  },
});

export function EChart({ option, height = 240, label }: { option: EChartsCoreOption; height?: number; label: string }) {
  return (
    <div role="img" aria-label={label} style={{ height }}>
      <ReactEChartsCore echarts={echarts} option={option} theme="tracewise" notMerge lazyUpdate style={{ height: "100%", width: "100%" }} opts={{ renderer: "canvas" }} />
    </div>
  );
}
