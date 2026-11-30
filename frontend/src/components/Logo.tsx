"use client";

import { animate, svg } from "animejs";
import { useRef } from "react";
import clsx from "clsx";
import { useAnime } from "@/lib/anime";

/**
 * Mark: a trace that runs flat, then spikes once; the orange dot is the incident.
 * anime.js draws the trace on mount, then pops the dot. Solid strokes on purpose: a shared
 * gradient id breaks when another copy of the logo is display:none.
 */
export function Logo({ className, withText = true }: { className?: string; withText?: boolean }) {
  const ref = useRef<SVGSVGElement>(null);
  useAnime(
    ref,
    () => {
      animate(svg.createDrawable(".trace"), { draw: ["0 0", "0 1"], duration: 900, ease: "inOutQuad" });
      animate(".dot", { scale: [0, 1.35, 1], opacity: [0, 1], delay: 750, duration: 500, ease: "outBack" });
    },
    [],
  );
  return (
    <span className={clsx("inline-flex items-center gap-2.5", className)}>
      <svg ref={ref} viewBox="0 0 32 32" className="h-7 w-7" aria-hidden>
        <rect x="1" y="1" width="30" height="30" rx="8" fill="#0e151b" stroke="#213139" />
        <path className="trace" d="M5 19h7l2.5-9 3.5 13 2.5-6H27" fill="none" stroke="#7fb3b8" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        <circle className="dot" cx="18" cy="23" r="2.2" fill="#d9702e" style={{ transformOrigin: "18px 23px", transformBox: "view-box" }} />
      </svg>
      {withText && <span className="text-[15px] font-semibold tracking-tight">Tracewise</span>}
    </span>
  );
}
