"use client";

import {
  animate,
  motion,
  useInView,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
  type HTMLMotionProps,
} from "motion/react";
import { useEffect, useRef, useState } from "react";
import clsx from "clsx";

/** Fades and lifts children in when they scroll into view. */
export function Reveal({ delay = 0, y = 24, className, ...rest }: HTMLMotionProps<"div"> & { delay?: number; y?: number }) {
  return (
    <motion.div
      initial={{ opacity: 0, y, filter: "blur(8px)" }}
      whileInView={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      viewport={{ once: true, margin: "-60px" }}
      transition={{ duration: 0.8, delay, ease: [0.16, 1, 0.3, 1] }}
      className={className}
      {...rest}
    />
  );
}

/** Counts up to `value` once visible. Renders an em dash while the value is unknown. */
export function AnimatedNumber({
  value,
  decimals = 0,
  suffix = "",
  className,
}: {
  value: number | null | undefined;
  decimals?: number;
  suffix?: string;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true });
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (value == null || !inView || reduce) return;
    const controls = animate(0, value, { duration: 1.4, ease: [0.16, 1, 0.3, 1], onUpdate: setShown });
    return () => controls.stop();
  }, [value, inView, reduce]);
  return (
    <span ref={ref} className={clsx("tabular-nums", className)}>
      {value == null ? "—" : (reduce ? value : shown).toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) + suffix}
    </span>
  );
}

/** Radial glow that follows the pointer inside its box. */
export function Spotlight({ className, color = "94 234 212" }: { className?: string; color?: string }) {
  const x = useMotionValue(-400);
  const y = useMotionValue(-400);
  const bg = useMotionTemplate`radial-gradient(520px circle at ${x}px ${y}px, rgb(${color} / 0.10), transparent 60%)`;
  return (
    <motion.div
      aria-hidden
      className={clsx("pointer-events-none absolute inset-0", className)}
      style={{ background: bg }}
      ref={(el) => {
        // Listen on the parent so the overlay never blocks clicks.
        const parent = el?.parentElement;
        if (!parent) return;
        const move = (e: PointerEvent) => {
          const r = parent.getBoundingClientRect();
          x.set(e.clientX - r.left);
          y.set(e.clientY - r.top);
        };
        parent.addEventListener("pointermove", move);
        return () => parent.removeEventListener("pointermove", move);
      }}
    />
  );
}

/** Pulls slightly toward the cursor, springs back on leave. */
export function Magnetic({ children, strength = 0.3, className }: { children: React.ReactNode; strength?: number; className?: string }) {
  const x = useSpring(0, { stiffness: 220, damping: 15 });
  const y = useSpring(0, { stiffness: 220, damping: 15 });
  return (
    <motion.div
      className={clsx("inline-block", className)}
      style={{ x, y }}
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        x.set((e.clientX - r.left - r.width / 2) * strength);
        y.set((e.clientY - r.top - r.height / 2) * strength);
      }}
      onPointerLeave={() => {
        x.set(0);
        y.set(0);
      }}
    >
      {children}
    </motion.div>
  );
}

/** A tilted card that follows the cursor in 3D. */
export function Tilt({ children, className }: { children: React.ReactNode; className?: string }) {
  const rx = useSpring(0, { stiffness: 180, damping: 18 });
  const ry = useSpring(0, { stiffness: 180, damping: 18 });
  return (
    <motion.div
      className={className}
      style={{ rotateX: rx, rotateY: ry, transformPerspective: 900 }}
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        ry.set(((e.clientX - r.left) / r.width - 0.5) * 10);
        rx.set(-((e.clientY - r.top) / r.height - 0.5) * 10);
      }}
      onPointerLeave={() => {
        rx.set(0);
        ry.set(0);
      }}
    >
      {children}
    </motion.div>
  );
}

/** Pulsing status dot. */
export function Pulse({ tone = "signal" }: { tone?: "signal" | "ember" | "amber" | "faint" }) {
  const color = { signal: "bg-signal", ember: "bg-ember", amber: "bg-amber", faint: "bg-faint" }[tone];
  return (
    <span className="relative inline-flex h-2 w-2">
      {tone !== "faint" && <span className={clsx("absolute inset-0 rounded-full", color)} style={{ animation: "pulse-ring 1.8s ease-out infinite" }} />}
      <span className={clsx("relative h-2 w-2 rounded-full", color)} />
    </span>
  );
}

/** Splits a headline into words that rise in one after another. */
export function WordsIn({ text, className, delay = 0 }: { text: string; className?: string; delay?: number }) {
  return (
    <span className={className}>
      {text.split(" ").map((w, i) => (
        <span key={i} className="inline-block overflow-hidden align-bottom pb-[0.08em]">
          <motion.span
            className="inline-block"
            initial={{ y: "110%", rotate: 4 }}
            animate={{ y: 0, rotate: 0 }}
            transition={{ duration: 0.9, delay: delay + i * 0.06, ease: [0.16, 1, 0.3, 1] }}
          >
            {w}&nbsp;
          </motion.span>
        </span>
      ))}
    </span>
  );
}
