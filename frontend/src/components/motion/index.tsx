"use client";

// Shared motion helpers. Numbers, headlines and magnetic buttons come from React Bits
// (reactbits.dev: CountUp, SplitText, Magnet); reveal-on-scroll and tilt stay on Motion.

import { motion, useSpring, type HTMLMotionProps } from "motion/react";
import clsx from "clsx";
import CountUp from "../reactbits/CountUp";
import Magnet from "../reactbits/Magnet";
import SplitText from "../reactbits/SplitText";

/** Fades and lifts children in when they scroll into view. */
export function Reveal({ delay = 0, y = 24, className, ...rest }: HTMLMotionProps<"div"> & { delay?: number; y?: number }) {
  return (
    <motion.div
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-60px" }}
      transition={{ duration: 0.7, delay, ease: [0.16, 1, 0.3, 1] }}
      className={className}
      {...rest}
    />
  );
}

/** React Bits CountUp, starting when visible. Renders an em dash while the value is unknown. */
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
  if (value == null) return <span className={clsx("tabular-nums", className)}>—</span>;
  const final = Number(value.toFixed(decimals)).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) + suffix;
  // Screen readers and crawlers get the real value, not the count-up's starting 0.
  return (
    <span className={clsx("tabular-nums", className)}>
      <span className="sr-only">{final}</span>
      <span aria-hidden="true">
        <CountUp key={value} to={value} decimals={decimals} separator="," suffix={suffix} duration={1.4} easing="expo" trigger="view" />
      </span>
    </span>
  );
}

/** React Bits Magnet: the child drifts toward the cursor, then springs back. */
export function Magnetic({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <Magnet padding={60} magnetStrength={4} maxOffset={10} wrapperClassName={clsx("inline-block", className)}>
      {children}
    </Magnet>
  );
}

/** A card that tilts toward the cursor in 3D. */
export function Tilt({ children, className }: { children: React.ReactNode; className?: string }) {
  const rx = useSpring(0, { stiffness: 180, damping: 18 });
  const ry = useSpring(0, { stiffness: 180, damping: 18 });
  return (
    <motion.div
      className={className}
      style={{ rotateX: rx, rotateY: ry, transformPerspective: 900 }}
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        ry.set(((e.clientX - r.left) / r.width - 0.5) * 8);
        rx.set(-((e.clientY - r.top) / r.height - 0.5) * 8);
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

/** React Bits SplitText: a headline whose words rise in one after another. */
export function WordsIn({ text, className, trigger = "load" }: { text: string; className?: string; trigger?: "load" | "view" }) {
  return (
    <SplitText
      text={text}
      tag="span"
      splitType="words"
      effect="rise"
      mask
      delay={70}
      duration={1}
      trigger={trigger}
      textAlign="left"
      className={clsx("inline-block", className)}
    />
  );
}
