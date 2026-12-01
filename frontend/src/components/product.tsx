"use client";

import clsx from "clsx";
import { AnimatedNumber } from "./motion";

const SOURCE = /^([\w.$]+):\s+/; // "dfs.FSNamesystem: ..." -> logger name + message
const VAR = /(<[A-Z]+>|<\*>)/; // split keeps the captured placeholders
const IS_VAR = /^(?:<[A-Z]+>|<\*>)$/;

/** Splits a mined template into its logger name and message. */
export function splitTemplate(text: string): { source: string | null; message: string } {
  if (text === "<session ends>") return { source: null, message: "Session ended earlier than normal" };
  const m = text.match(SOURCE);
  return m ? { source: m[1], message: text.slice(m[0].length) } : { source: null, message: text };
}

/** A log template as readable text: placeholders become quiet chips, the logger name is optional. */
export function Template({ text, showSource = false, className }: { text: string; showSource?: boolean; className?: string }) {
  const { source, message } = splitTemplate(text);
  return (
    <span className={className}>
      {showSource && source && <span className="mr-2 font-mono text-[0.85em] text-faint">{source}</span>}
      {message.split(VAR).map((part, i) =>
        IS_VAR.test(part) ? (
          <span key={i} className="tpl-var" title={part === "<*>" ? "variable value" : part.slice(1, -1).toLowerCase()}>
            {part === "<*>" ? "…" : part.slice(1, -1)}
          </span>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </span>
  );
}

export type Stat = { label: string; value: number | null | undefined; decimals?: number; suffix?: string; tone?: string; sub?: React.ReactNode };

/** One panel of metrics separated by hairlines (instead of a row of identical tiles). */
export function StatStrip({ stats, loading }: { stats: Stat[]; loading?: boolean }) {
  return (
    // 1px gaps over a line-coloured background draw the dividers, so wrapping at any width stays clean.
    <dl className="panel flex flex-wrap gap-px overflow-clip bg-line">
      {stats.map((s) => (
        <div key={s.label} className="min-w-[9.5rem] flex-1 basis-[calc(50%-1px)] bg-surface px-5 py-4 sm:basis-[150px]">
          <dt className="text-xs text-faint">{s.label}</dt>
          <dd className={clsx("mt-1.5 text-2xl font-semibold tracking-tight", s.tone)}>
            {loading ? <span className="skeleton inline-block h-7 w-20" /> : <AnimatedNumber value={s.value} decimals={s.decimals} suffix={s.suffix} />}
          </dd>
          {s.sub && <dd className="mt-1 text-xs text-faint">{s.sub}</dd>}
        </div>
      ))}
    </dl>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A timestamp read from a log, shown exactly as logged (no timezone shift, seconds kept). */
export function fmtLogTime(iso: string | null | undefined) {
  if (!iso) return "—";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)/);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}, ${m[4]}` : iso;
}

/** "30 Nov, 17:01" in the viewer's timezone, for times the app records (stored in UTC). */
export function fmtTime(iso: string | null | undefined, withYear = false) {
  if (!iso) return "—";
  const d = new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : `${iso}Z`); // naive values are UTC
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-GB", { day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}), hour: "2-digit", minute: "2-digit" });
}
