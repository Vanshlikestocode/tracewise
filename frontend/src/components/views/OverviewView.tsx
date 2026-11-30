"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, FileText, FlaskConical, Loader2, Trash2, UploadCloud } from "lucide-react";
import clsx from "clsx";
import { api, type Analysis, type Health, type Overview } from "@/lib/api";
import { ErrorState, PageHeader, useApi } from "../AppShell";
import { AnimatedNumber, Pulse } from "../motion";

export function OverviewView() {
  const router = useRouter();
  const analyses = useApi<Analysis[]>("/api/analyses");
  const overview = useApi<Overview>("/api/overview");
  const health = useApi<Health>("/api/health");
  const maxMb = health.data?.limits.max_upload_mb;
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const pending = analyses.data?.some((a) => a.status === "queued" || a.status === "running");
  const { reload: reloadAnalyses } = analyses;
  const { reload: reloadOverview } = overview;
  useEffect(() => {
    if (!pending) return;
    const id = setInterval(() => {
      reloadAnalyses();
      reloadOverview();
    }, 1200);
    return () => clearInterval(id);
  }, [pending, reloadAnalyses, reloadOverview]);

  async function start(form: FormData) {
    setUploading(true);
    setUploadError(null);
    try {
      const a = await api<Analysis>("/api/analyses", { method: "POST", body: form });
      router.push(`/app/analyses/${a.id}`);
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : "Upload failed");
      setUploading(false);
    }
  }

  function uploadFile(file: File | undefined) {
    if (!file) return;
    if (maxMb && file.size > maxMb * 1024 * 1024) {
      setUploadError(`${file.name} is ${(file.size / 2 ** 20).toFixed(1)} MB; this server accepts up to ${maxMb} MB per file.`);
      return;
    }
    const form = new FormData();
    form.append("file", file);
    start(form);
  }

  async function remove(a: Analysis) {
    if (!confirm(`Delete "${a.name}" and its incidents? This cannot be undone.`)) return;
    await api(`/api/analyses/${a.id}`, { method: "DELETE" });
    analyses.setData((list) => list?.filter((x) => x.id !== a.id) ?? null);
    reloadOverview();
  }

  const o = overview.data;
  const stats = [
    { label: "Log lines analyzed", value: o?.lines },
    { label: "Sessions scored", value: o?.sessions },
    { label: "Anomalous sessions", value: o?.anomalous_sessions, tone: "text-ember" },
    {
      label: "Open incidents",
      value: o ? (o.incidents_by_status.open ?? 0) : undefined,
      tone: "text-amber",
    },
  ];

  return (
    <>
      <PageHeader eyebrow="Workspace" title={<>Incident <span className="italic text-muted">radar</span></>} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((s, i) => (
          <motion.div
            key={s.label}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.06 }}
            className="card p-5"
          >
            <div className="text-xs text-faint">{s.label}</div>
            <div className={clsx("mt-2 text-3xl font-semibold tracking-tight", s.tone)}>
              {overview.loading ? <span className="skeleton inline-block h-8 w-24" /> : <AnimatedNumber value={s.value ?? 0} />}
            </div>
          </motion.div>
        ))}
      </div>
      {o && (o.verdicts.true_positive || o.verdicts.false_positive) ? (
        <p className="mt-3 text-sm text-muted">
          Measured triage precision from your verdicts:{" "}
          <span className="font-mono text-signal">{((o.triage_precision ?? 0) * 100).toFixed(1)}%</span> (
          {o.verdicts.true_positive ?? 0} confirmed, {o.verdicts.false_positive ?? 0} false positives)
        </p>
      ) : null}

      <motion.div
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          uploadFile(e.dataTransfer.files[0]);
        }}
        animate={{ scale: drag ? 1.01 : 1, borderColor: drag ? "rgba(94,234,212,0.6)" : "rgba(29,33,43,1)" }}
        className="relative mt-8 overflow-hidden rounded-2xl border border-dashed bg-surface/60 p-8"
      >
        <motion.div
          aria-hidden
          className="absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[radial-gradient(closest-side,rgba(94,234,212,0.12),transparent)]"
          animate={{ scale: drag ? 1.6 : [1, 1.15, 1] }}
          transition={drag ? { duration: 0.4 } : { duration: 6, repeat: Infinity }}
        />
        <div className="relative flex flex-wrap items-center gap-6">
          <motion.div animate={{ y: drag ? -6 : [0, -4, 0] }} transition={drag ? {} : { duration: 3, repeat: Infinity }} className="rounded-2xl border border-line bg-raised p-4">
            <UploadCloud className="h-7 w-7 text-signal" />
          </motion.div>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-medium">Drop a log file to analyze</h2>
            <p className="mt-1 text-sm text-muted">
              Plain-text logs{maxMb ? ` up to ${maxMb} MB` : ""}. The model was trained on HDFS; other formats parse, but their
              templates count as unseen.
            </p>
          </div>
          <input ref={input} type="file" accept=".log,.txt,text/plain" className="hidden" onChange={(e) => uploadFile(e.target.files?.[0])} />
          <div className="flex gap-3">
            <button
              disabled={uploading}
              onClick={() => input.current?.click()}
              className="flex items-center gap-2 rounded-xl border border-line bg-raised px-4 py-2.5 text-sm hover:border-faint disabled:opacity-50"
            >
              <FileText className="h-4 w-4" /> Choose file
            </button>
            <button
              disabled={uploading}
              onClick={() => {
                const f = new FormData();
                f.append("use_sample", "true");
                start(f);
              }}
              className="flex items-center gap-2 rounded-xl bg-signal px-4 py-2.5 text-sm font-medium text-ink disabled:opacity-50"
            >
              {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <FlaskConical className="h-4 w-4" />}
              Run demo sample
            </button>
          </div>
        </div>
        {uploadError && <p role="alert" className="relative mt-4 text-sm text-ember">{uploadError}</p>}
      </motion.div>

      <h2 className="mt-12 mb-4 text-sm font-medium text-muted">Analyses</h2>
      {analyses.error && <ErrorState message={analyses.error} retry={reloadAnalyses} />}
      {analyses.loading && (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-20" />
          ))}
        </div>
      )}
      {analyses.data?.length === 0 && (
        <div className="card grid place-items-center p-12 text-center">
          <p className="font-display text-2xl">Nothing analyzed yet</p>
          <p className="mt-2 max-w-sm text-sm text-muted">Run the demo sample: 22,693 real HDFS lines from the held-out test period, about 3% of sessions anomalous.</p>
        </div>
      )}
      <motion.ul layout className="space-y-3">
        <AnimatePresence initial={false}>
          {analyses.data?.map((a, i) => (
            <motion.li
              key={a.id}
              layout
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0, transition: { delay: i * 0.04 } }}
              exit={{ opacity: 0, x: 40, height: 0 }}
              className="card group flex items-center gap-5 p-5 hover:border-faint/60 transition-colors"
            >
              <Pulse tone={a.status === "done" ? (a.summary?.anomalous_sessions ? "ember" : "signal") : a.status === "failed" ? "ember" : "amber"} />
              <Link href={`/app/analyses/${a.id}`} className="min-w-0 flex-1">
                <div className="truncate font-medium">{a.name}</div>
                <div className="mt-1 text-xs text-faint">
                  {new Date(a.created_at).toLocaleString()} ·{" "}
                  {a.status === "done" && a.summary
                    ? `${a.summary.lines.toLocaleString()} lines · ${a.summary.sessions.toLocaleString()} sessions · ${a.summary.processing_ms} ms`
                    : a.status === "failed"
                      ? `failed: ${a.error}`
                      : `${a.status}…`}
                </div>
              </Link>
              {a.status === "done" && a.summary && (
                <div className="hidden text-right sm:block">
                  <div className="font-mono text-lg text-ember">{a.summary.incidents}</div>
                  <div className="text-xs text-faint">incidents</div>
                </div>
              )}
              <button aria-label={`Delete ${a.name}`} onClick={() => remove(a)} className="rounded-lg p-2 text-faint opacity-0 hover:bg-raised hover:text-ember group-hover:opacity-100 focus:opacity-100">
                <Trash2 className="h-4 w-4" />
              </button>
              <Link href={`/app/analyses/${a.id}`} aria-label="Open" className="text-faint group-hover:text-signal">
                <ArrowUpRight className="h-5 w-5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
              </Link>
            </motion.li>
          ))}
        </AnimatePresence>
      </motion.ul>
    </>
  );
}
