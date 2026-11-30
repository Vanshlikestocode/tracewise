"use client";

import Link from "next/link";
import { motion, useScroll, useTransform, useMotionValueEvent } from "motion/react";
import { useRef, useState } from "react";
import { ArrowRight, Binary, Brain, GitMerge, ListChecks, ShieldCheck } from "lucide-react";
import clsx from "clsx";
import { Logo } from "./Logo";
import { LogStream } from "./LogStream";
import { AnimatedNumber, Magnetic, Reveal, Tilt, WordsIn } from "./motion";
import { animate, stagger, svg } from "animejs";
import { useAnime } from "@/lib/anime";
import evalSummary from "@/data/eval-summary.json";

const R = evalSummary.results as Record<string, { auc_pr: number | null; f1: number; precision: number; recall: number }>;
const testSessions = evalSummary.meta.splits.test.sessions;

const STAGES = [
  {
    icon: Binary,
    title: "Mine templates",
    body: "A hand-written Drain parser masks IPs, block ids and numbers, then routes each message through a fixed-depth tree to a template. 11.2M lines become 43 event types.",
    tag: "parser.py",
  },
  {
    icon: Brain,
    title: "Learn normal order",
    body: "An LSTM trained only on healthy sessions predicts the next event, including an explicit END token, so a session that stops early is as surprising as one that does something odd.",
    tag: "model.py · DeepLog + END",
  },
  {
    icon: GitMerge,
    title: "Fuse with conformal p-values",
    body: "Sequence surprise and PCA count residuals live on different scales. Both are turned into p-values against held-out normal sessions, and the rarer one wins.",
    tag: "Fusion · −ln(min p)",
  },
  {
    icon: ListChecks,
    title: "Triage incidents",
    body: "Anomalous sessions that break the same way are grouped into one incident. A local LLM drafts a brief, and the brief is rejected if it cites a template it was never shown.",
    tag: "brief.py · grounded",
  },
];

function Nav() {
  const { scrollY } = useScroll();
  const [solid, setSolid] = useState(false);
  useMotionValueEvent(scrollY, "change", (v) => setSolid(v > 24));
  return (
    <motion.header
      initial={{ y: -40, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
      className={clsx(
        "fixed inset-x-0 top-0 z-50 transition-colors duration-300",
        solid ? "border-b border-line bg-ink/75 backdrop-blur-xl" : "border-b border-transparent",
      )}
    >
      <nav className="mx-auto flex h-16 max-w-6xl items-center px-6">
        <Link href="/" aria-label="Tracewise home">
          <Logo />
        </Link>
        <div className="ml-10 hidden gap-7 text-sm text-muted md:flex">
          <a href="#how" className="hover:text-fg transition-colors">How it works</a>
          <a href="#results" className="hover:text-fg transition-colors">Results</a>
          <a href="#triage" className="hover:text-fg transition-colors">Triage</a>
        </div>
        <div className="ml-auto flex items-center gap-3 text-sm">
          <Link href="/login" className="px-3 py-2 text-muted hover:text-fg transition-colors">Sign in</Link>
          <Link href="/signup" className="rounded-md bg-fg px-4 py-2 font-medium text-ink hover:bg-signal transition-colors">
            Get started
          </Link>
        </div>
      </nav>
    </motion.header>
  );
}

function Hero() {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end start"] });
  const y = useTransform(scrollYProgress, [0, 1], [0, 140]);
  const scale = useTransform(scrollYProgress, [0, 1], [1, 0.92]);
  const fade = useTransform(scrollYProgress, [0, 0.8], [1, 0]);
  const copyY = useTransform(scrollYProgress, [0, 1], [0, 60]);
  return (
    <section ref={ref} className="relative overflow-clip pt-36 pb-24">
      <div className="relative mx-auto grid max-w-6xl items-center gap-14 px-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
        <motion.div style={{ y: copyY, opacity: fade }}>
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="mb-7 inline-flex items-center gap-2 rounded-md border border-line bg-surface/70 px-3 py-1.5 text-xs text-muted backdrop-blur"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-signal" /> Self-hostable · LLM runs on your own hardware, never a third-party API
          </motion.div>
          <h1 className="font-display text-[clamp(2.6rem,5vw,4.4rem)] leading-[1.02] tracking-tight">
            <WordsIn text="Find the incident" />
            <br />
            <WordsIn text="in the noise." className="text-ember" />
          </h1>
          <motion.p
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.7, duration: 0.8 }}
            className="mt-7 max-w-lg text-lg leading-relaxed text-muted"
          >
            Tracewise learns how your system&apos;s sessions normally unfold, then turns millions of log lines into a short,
            ranked queue of incidents, each one explained in terms of the events that broke the pattern.
          </motion.p>
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.85, duration: 0.8 }}
            className="mt-10 flex flex-wrap items-center gap-4"
          >
            <Magnetic>
              <Link
                href="/signup"
                className="group inline-flex items-center gap-2 rounded-md bg-fg px-6 py-3.5 font-medium text-ink transition-colors hover:bg-signal"
              >
                Analyze a log
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
              </Link>
            </Magnetic>
            <a href="#results" className="rounded-md border border-line px-6 py-3.5 text-muted hover:border-faint hover:text-fg transition-colors">
              See the evaluation
            </a>
          </motion.div>
        </motion.div>
        <motion.div
          className="min-w-0"
          style={{ y, scale }}
          initial={{ opacity: 0, y: 40, rotateX: 12 }}
          animate={{ opacity: 1, y: 0, rotateX: 0 }}
          transition={{ duration: 1.1, delay: 0.35, ease: [0.16, 1, 0.3, 1] }}
        >
          <Tilt>
            <LogStream />
          </Tilt>
        </motion.div>
      </div>
    </section>
  );
}

function Ticker() {
  const items = [
    ["11,175,629", "real HDFS log lines parsed"],
    ["43", "event templates mined"],
    [testSessions.toLocaleString(), "held-out test sessions"],
    [String(R.tracewise_fused.auc_pr), "AUC-PR without labels"],
    ["0", "bytes sent to a cloud LLM"],
  ];
  return (
    <div className="relative border-y border-line bg-surface/60 py-5 overflow-clip">
      <div className="flex w-max gap-14 whitespace-nowrap" style={{ animation: "marquee 38s linear infinite" }}>
        {[...items, ...items].map(([v, l], i) => (
          <span key={i} className="flex items-baseline gap-3 text-sm">
            <span className="font-mono text-fg">{v}</span>
            <span className="text-faint">{l}</span>
            <span className="text-line">◆</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function HowItWorks() {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start 0.7", "end 0.6"] });
  const fill = useTransform(scrollYProgress, [0, 1], ["0%", "100%"]);
  const [active, setActive] = useState(0);
  useMotionValueEvent(scrollYProgress, "change", (v) => setActive(Math.min(STAGES.length - 1, Math.floor(v * STAGES.length))));
  // anime.js: the active stage's icon redraws its strokes each time the stage lights up.
  const stages = useRef<HTMLDivElement>(null);
  useAnime(
    stages,
    () => {
      animate(svg.createDrawable(`[data-stage="${active}"] svg :is(path, line, rect, circle, polyline)`), {
        draw: ["0 0", "0 1"],
        duration: 900,
        delay: stagger(80),
        ease: "inOutQuad",
      });
    },
    [active],
  );
  return (
    <section id="how" ref={ref} className="relative mx-auto max-w-6xl px-6 py-32">
      <Reveal className="max-w-2xl">
        <p className="font-mono text-xs uppercase tracking-[0.2em] text-signal">How it works</p>
        <h2 className="mt-4 font-display text-5xl leading-tight">
          Four stages, each one <span className="text-muted">testable on its own.</span>
        </h2>
      </Reveal>
      <div className="relative mt-20 grid gap-6 md:grid-cols-[48px_minmax(0,1fr)]">
        <div className="relative hidden md:block">
          <div className="absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-line" />
          <motion.div className="absolute left-1/2 top-0 w-px -translate-x-1/2 bg-signal" style={{ height: fill }} />
        </div>
        <div ref={stages} className="space-y-6">
          {STAGES.map((s, i) => (
            <motion.div
              key={s.title}
              animate={{ opacity: i <= active ? 1 : 0.35, x: i === active ? 8 : 0 }}
              transition={{ type: "spring", stiffness: 120, damping: 20 }}
              className={clsx("card relative overflow-clip p-7", i === active && "border-signal/40")}
            >
              <div className="relative flex items-start gap-5">
                <div data-stage={i} className={clsx("rounded-md border p-3 transition-colors", i <= active ? "border-signal/40 text-signal" : "border-line text-faint")}>
                  <s.icon className="h-5 w-5" />
                </div>
                <div className="flex-1">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-mono text-xs text-faint">0{i + 1}</span>
                    <h3 className="text-xl font-medium">{s.title}</h3>
                    <span className="ml-auto rounded-md border border-line px-2.5 py-1 font-mono text-[11px] text-muted">{s.tag}</span>
                  </div>
                  <p className="mt-3 max-w-2xl leading-relaxed text-muted">{s.body}</p>
                </div>
              </div>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}

const DETECTORS: [string, string, string][] = [
  ["supervised_reference", "Supervised reference", "needs labels; not used"],
  ["tracewise_fused", "Tracewise (fused)", "no labels"],
  ["deeplog_lstm", "LSTM alone (+END)", "no labels"],
  ["pca_spe", "PCA residual (Xu et al.)", "no labels"],
  ["isolation_forest", "Isolation Forest", "no labels"],
];

function Results() {
  return (
    <section id="results" className="relative border-t border-line bg-surface/40 py-32">
      <div className="mx-auto max-w-6xl px-6">
        <Reveal className="grid gap-10 lg:grid-cols-2">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-signal">Evaluation</p>
            <h2 className="mt-4 font-display text-5xl leading-tight">
              Ranks incidents almost as well as a model <span className="text-muted">that cheats with labels.</span>
            </h2>
          </div>
          <p className="self-end leading-relaxed text-muted">
            Chronological split of Loghub HDFS_v1: train on the first half of sessions, tune on the next 10%, report on the last
            {" "}{testSessions.toLocaleString()}. AUC-PR measures how well the incident queue is ordered. F1 uses a threshold frozen on
            validation, and there the plain PCA baseline still edges ahead. We report that as measured.
          </p>
        </Reveal>
        <div className="mt-16 space-y-4">
          {DETECTORS.map(([key, label, note], i) => {
            const r = R[key];
            const auc = r.auc_pr ?? 0;
            return (
              <Reveal key={key} delay={i * 0.07}>
                <div className="grid items-center gap-4 md:grid-cols-[260px_minmax(0,1fr)_150px]">
                  <div>
                    <div className={clsx("font-medium", key === "tracewise_fused" && "text-signal")}>{label}</div>
                    <div className="text-xs text-faint">{note}</div>
                  </div>
                  <div className="relative h-9 overflow-clip rounded-lg bg-raised">
                    <motion.div
                      initial={{ width: 0 }}
                      whileInView={{ width: `${auc * 100}%` }}
                      viewport={{ once: true }}
                      transition={{ duration: 1.4, delay: 0.15 + i * 0.08, ease: [0.16, 1, 0.3, 1] }}
                      className={clsx(
                        "h-full rounded-lg",
                        key === "tracewise_fused"
                          ? "bg-signal"
                          : key === "supervised_reference"
                            ? "bg-[repeating-linear-gradient(135deg,#2e3f47_0_6px,#1a272e_6px_12px)]"
                            : "bg-deep",
                      )}
                    />
                  </div>
                  <div className="flex gap-5 font-mono text-sm md:justify-end">
                    <span>
                      <span className="text-faint">AUC </span>
                      <AnimatedNumber value={auc} decimals={3} />
                    </span>
                    <span>
                      <span className="text-faint">F1 </span>
                      <AnimatedNumber value={r.f1} decimals={3} />
                    </span>
                  </div>
                </div>
              </Reveal>
            );
          })}
        </div>
        <p className="mt-10 text-xs text-faint">
          Source data:{" "}
          <a href="https://github.com/logpai/loghub" target="_blank" rel="noreferrer" className="underline decoration-line underline-offset-4 hover:text-muted">
            Loghub HDFS_v1
          </a>{" "}
          (Zhu et al., ISSRE 2023), used under CC BY 4.0.
        </p>
      </div>
    </section>
  );
}

function TriagePreview() {
  return (
    <section id="triage" className="mx-auto grid max-w-6xl items-center gap-16 px-6 py-32 lg:grid-cols-2">
      <Reveal>
        <p className="font-mono text-xs uppercase tracking-[0.2em] text-signal">Triage</p>
        <h2 className="mt-4 font-display text-5xl leading-tight">
          Every alert shows <span className="text-muted">what it expected instead.</span>
        </h2>
        <ul className="mt-8 space-y-4 text-muted">
          {[
            "Sessions that break the same way collapse into one incident with a stable fingerprint.",
            "The flagged step shows the model's top expectations and their probabilities.",
            "LLM briefs come from a local model and are rejected unless every cited template was in its context.",
            "Mark incidents true or false positive. Your measured precision is computed from those verdicts.",
          ].map((t) => (
            <li key={t} className="flex gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 flex-none text-signal" /> {t}
            </li>
          ))}
        </ul>
      </Reveal>
      <Reveal delay={0.15}>
        <Tilt>
          <div className="card relative overflow-clip p-6 font-mono text-[12.5px]">
            <div className="mb-5 flex items-center gap-2 text-xs">
              <span className="rounded-md bg-ember/15 px-2.5 py-1 text-ember ring-1 ring-ember/30">high</span>
              <span className="text-faint">Example incident · 2 sessions</span>
            </div>
            <div className="mb-4 text-fg">NameSystem.addStoredBlock: Redundant addStoredBlock request…</div>
            <div className="flex flex-wrap gap-1.5">
              {["E1", "E1", "E2", "E1", "E3", "E4", "E3", "E4", "E3", "E4", "E5", "E5", "E21", "E5", "E32"].map((e, i) => (
                <motion.span
                  key={i}
                  initial={{ opacity: 0, scale: 0.6 }}
                  whileInView={{ opacity: 1, scale: 1 }}
                  viewport={{ once: true }}
                  transition={{ delay: 0.3 + i * 0.05, type: "spring", stiffness: 300, damping: 18 }}
                  className={clsx(
                    "rounded-md px-2 py-1",
                    e === "E21" ? "bg-ember/20 text-ember ring-1 ring-ember/50" : "bg-raised text-muted",
                  )}
                >
                  {e}
                </motion.span>
              ))}
            </div>
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: 1.2 }}
              className="mt-5 rounded-md border border-line bg-ink/60 p-4 text-muted"
            >
              step 13 saw <span className="text-ember">E21</span>; model expected{" "}
              <span className="text-signal">E5 p=0.993</span>, E3 p=0.005, E32 p=0.001
            </motion.div>
          </div>
        </Tilt>
      </Reveal>
    </section>
  );
}

function Footer() {
  return (
    <footer className="relative overflow-clip border-t border-line">
      <div className="relative mx-auto max-w-6xl px-6 py-28 text-center">
        <Reveal>
          <h2 className="font-display text-[clamp(2.2rem,4.4vw,3.6rem)] leading-[1.05]">
            Your next outage is <span className="text-ember">already in the logs.</span>
          </h2>
          <div className="mt-10 flex justify-center">
            <Magnetic>
              <Link href="/signup" className="inline-flex items-center gap-2 rounded-md bg-fg px-7 py-4 font-medium text-ink hover:bg-signal transition-colors">
                Start a workspace <ArrowRight className="h-4 w-4" />
              </Link>
            </Magnetic>
          </div>
        </Reveal>
        <div className="mt-24 flex flex-wrap items-center justify-between gap-x-10 gap-y-6 border-t border-line pt-10 text-sm text-faint">
          <Logo />
          <nav aria-label="Footer" className="flex flex-wrap gap-x-7 gap-y-3">
            <a href="#how" className="hover:text-fg transition-colors">How it works</a>
            <a href="#results" className="hover:text-fg transition-colors">Results</a>
            <a href="#triage" className="hover:text-fg transition-colors">Triage</a>
            <Link href="/login" className="hover:text-fg transition-colors">Sign in</Link>
            <Link href="/signup" className="hover:text-fg transition-colors">Get started</Link>
          </nav>
          <span>© Tracewise</span>
        </div>
      </div>
    </footer>
  );
}

export function Landing() {
  return (
    <main className="relative">
      <Nav />
      <Hero />
      <Ticker />
      <HowItWorks />
      <Results />
      <TriagePreview />
      <Footer />
    </main>
  );
}
