"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import hero from "@/data/hero-lines.json";

type Row = { id: number; text: string; anomalous: boolean };

/**
 * A live-feeling terminal: real HDFS lines (Loghub, CC-BY-4.0) stream in; lines from
 * sessions the model flagged on the demo sample get caught by the scanner.
 */
export function LogStream({ rows = 13 }: { rows?: number }) {
  const deck = useMemo(() => {
    const out: Omit<Row, "id">[] = [];
    let a = 0;
    hero.normal.forEach((text, i) => {
      out.push({ text, anomalous: false });
      if (i % 4 === 3 && a < hero.anomalous.length) out.push({ text: hero.anomalous[a++], anomalous: true });
    });
    return out;
  }, []);
  const [cursor, setCursor] = useState(rows);

  useEffect(() => {
    const id = setInterval(() => setCursor((c) => c + 1), 900);
    return () => clearInterval(id);
  }, []);

  const visible: Row[] = Array.from({ length: rows }, (_, i) => {
    const n = cursor - rows + i;
    return { id: n, ...deck[n % deck.length] };
  });
  const perCycle = deck.filter((r) => r.anomalous).length;
  const caught =
    Math.floor(cursor / deck.length) * perCycle + deck.slice(0, cursor % deck.length).filter((r) => r.anomalous).length;

  return (
    <div className="card relative overflow-hidden font-mono text-[11.5px] leading-[1.9] shadow-[0_40px_120px_-40px_rgba(94,234,212,0.25)]">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5 text-faint">
        <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]/80" />
        <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]/80" />
        <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]/80" />
        <span className="ml-3">hdfs-datanode.log</span>
        <span className="ml-auto flex items-center gap-2 text-signal">
          <span className="h-1.5 w-1.5 rounded-full bg-signal animate-pulse" /> scoring live
        </span>
      </div>
      <div className="relative h-[290px] overflow-hidden px-4 py-2">
        <AnimatePresence initial={false}>
          {visible.map((r, i) => (
            <motion.div
              key={r.id}
              layout
              initial={{ opacity: 0, y: 14, filter: "blur(4px)" }}
              animate={{ opacity: i === 0 ? 0.25 : 1, y: 0, filter: "blur(0px)" }}
              exit={{ opacity: 0, y: -14 }}
              transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
              className={clsx(
                "relative truncate whitespace-pre rounded px-1.5",
                r.anomalous ? "text-ember" : "text-muted",
              )}
            >
              {r.anomalous && (
                <motion.span
                  layoutId={`hl-${r.id}`}
                  className="absolute inset-0 -z-0 rounded bg-ember/10 ring-1 ring-ember/40"
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  style={{ originX: 0 }}
                  transition={{ duration: 0.6, ease: "easeOut" }}
                />
              )}
              <span className="relative">{r.text}</span>
            </motion.div>
          ))}
        </AnimatePresence>
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-transparent via-signal/10 to-transparent"
          style={{ animation: "scan 3.6s cubic-bezier(.5,0,.5,1) infinite" }}
        />
      </div>
      <div className="flex items-center justify-between gap-4 whitespace-nowrap border-t border-line px-4 py-2 text-faint">
        <span>
          flagged lines <span className="text-ember tabular-nums">{caught}</span>
        </span>
        <span className="truncate">LSTM + PCA · conformal fusion</span>
      </div>
    </div>
  );
}
