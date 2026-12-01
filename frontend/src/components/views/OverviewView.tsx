"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { ChevronRight, FlaskConical, Inbox, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api, type Analysis, type Health, type InboxIncident, type Overview } from "@/lib/api";
import { ErrorState, PageHeader, SeverityBadge, useApi } from "../AppShell";
import { Pulse } from "../motion";
import { StatStrip, Template, fmtLogTime, fmtTime } from "../product";
import FileUpload from "../watermelon/file-upload";

const INBOX_LIMIT = 8;

export function OverviewView() {
  const router = useRouter();
  const analyses = useApi<Analysis[]>("/api/analyses");
  const overview = useApi<Overview>("/api/overview");
  const inbox = useApi<InboxIncident[]>(`/api/incidents?status=open&limit=${INBOX_LIMIT}`);
  const health = useApi<Health>("/api/health");
  const maxMb = health.data?.limits.max_upload_mb;
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const pending = analyses.data?.some((a) => a.status === "queued" || a.status === "running");
  const { reload: reloadAnalyses } = analyses;
  const { reload: reloadOverview } = overview;
  const { reload: reloadInbox } = inbox;
  useEffect(() => {
    if (!pending) return;
    const id = setInterval(() => {
      reloadAnalyses();
      reloadOverview();
      reloadInbox();
    }, 1200);
    return () => clearInterval(id);
  }, [pending, reloadAnalyses, reloadOverview, reloadInbox]);
  // One last refresh when the final analysis finishes, so stats never stop on a stale poll.
  const wasPending = useRef(false);
  useEffect(() => {
    if (wasPending.current && !pending) {
      reloadOverview();
      reloadInbox();
    }
    wasPending.current = !!pending;
  }, [pending, reloadOverview, reloadInbox]);

  async function start(form: FormData) {
    setUploading(true);
    setUploadError(null);
    try {
      const a = await api<Analysis>("/api/analyses", { method: "POST", body: form });
      router.push(`/app/analyses/${a.id}`);
    } catch (e) {
      const message = e instanceof Error ? e.message : "Upload failed";
      setUploadError(message);
      toast.error(message);
      setUploading(false);
    }
  }

  function uploadFile(file: File) {
    const form = new FormData();
    form.append("file", file);
    start(form);
  }

  const o = overview.data;
  const open = o?.incidents_by_status.open ?? 0;
  const tp = o?.verdicts.true_positive ?? 0;
  const fp = o?.verdicts.false_positive ?? 0;
  const empty = analyses.data?.length === 0;
  const ready = !inbox.loading && !analyses.loading;

  return (
    <>
      <PageHeader
        title="Overview"
        meta={
          o ? (
            <>
              <span>{o.analyses} {o.analyses === 1 ? "analysis" : "analyses"}</span>
              <span className="text-line" aria-hidden>/</span>
              <span>{open} open {open === 1 ? "incident" : "incidents"}</span>
            </>
          ) : null
        }
      />

      <StatStrip
        loading={overview.loading}
        stats={[
          { label: "Log lines analyzed", value: o?.lines },
          { label: "Sessions scored", value: o?.sessions },
          {
            label: "Anomalous sessions",
            value: o?.anomalous_sessions,
            tone: o?.anomalous_sessions ? "text-ember" : undefined,
            sub: o?.sessions ? `${((100 * o.anomalous_sessions) / o.sessions).toFixed(1)}% of sessions` : "—",
          },
          { label: "Open incidents", value: o ? open : undefined, tone: open ? "text-amber" : undefined, sub: o ? `${o.incidents_by_status.acknowledged ?? 0} acknowledged` : "—" },
          {
            label: "Measured triage precision",
            value: o?.triage_precision != null ? o.triage_precision * 100 : null,
            decimals: 1,
            suffix: "%",
            tone: o?.triage_precision != null ? "text-signal" : undefined,
            sub: tp + fp ? `${tp} confirmed · ${fp} false positive` : "Mark verdicts to measure",
          },
        ]}
      />

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="panel min-w-0 overflow-clip" aria-labelledby="inbox-title">
          <div className="panel-head">
            <Inbox className="h-4 w-4 text-faint" aria-hidden />
            <h2 id="inbox-title">Needs attention</h2>
            {open > 0 && <span className="font-mono text-xs text-faint">{open}</span>}
          </div>
          {(inbox.error || analyses.error) && (
            <div className="p-4">
              <ErrorState message={(inbox.error || analyses.error)!} retry={() => { reloadInbox(); reloadAnalyses(); }} />
            </div>
          )}
          {!ready && !inbox.error && (
            <div className="space-y-px p-2">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="skeleton h-14" />
              ))}
            </div>
          )}
          {ready && empty && (
            <div className="grid place-items-center px-8 py-16 text-center">
              <p className="text-lg font-medium">Nothing analyzed yet</p>
              <p className="mt-2 max-w-sm text-sm text-muted">Upload a log on the right, or try the sample: 22,693 real HDFS lines with about 3% of sessions anomalous.</p>
            </div>
          )}
          {ready && !empty && inbox.data?.length === 0 && (
            <div className="grid place-items-center px-8 py-16 text-center">
              <p className="text-lg font-medium">No open incidents</p>
              <p className="mt-2 max-w-sm text-sm text-muted">Everything found so far is acknowledged or resolved. New analyses will land here.</p>
            </div>
          )}
          {!!inbox.data?.length && (
            <ul className="rows">
              {inbox.data.map((inc, i) => (
                <motion.li key={inc.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.035, duration: 0.3 }}>
                  <Link href={`/app/incidents/${inc.id}`} className="row-link group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4 px-5 py-3.5">
                    <SeverityBadge severity={inc.severity} />
                    <div className="min-w-0">
                      <Template text={inc.title} className="line-clamp-2 text-sm sm:block sm:truncate" />
                      <div className="mt-0.5 truncate text-xs text-faint">
                        <span className="sm:hidden">{inc.session_count} {inc.session_count === 1 ? "session" : "sessions"} · </span>
                        {inc.analysis_name} · first seen {fmtLogTime(inc.first_seen)}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="hidden text-right text-xs text-faint sm:inline">
                        <span className="font-mono text-sm text-fg">{inc.session_count}</span> {inc.session_count === 1 ? "session" : "sessions"}
                      </span>
                      <ChevronRight className="h-4 w-4 text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-signal" aria-hidden />
                    </div>
                  </Link>
                </motion.li>
              ))}
            </ul>
          )}
          {open > INBOX_LIMIT && (
            <p className="border-t border-line px-5 py-3 text-xs text-faint">
              Showing the {INBOX_LIMIT} most urgent of {open}. Open an analysis to see all of its incidents.
            </p>
          )}
        </section>

        <div className="min-w-0 space-y-6">
          <section aria-label="New analysis">
            <FileUpload
              compact
              className="bg-surface"
              busy={uploading}
              maxFileSize={maxMb}
              onFile={uploadFile}
              title="New analysis"
              description="Drop a plain-text log here. The model knows HDFS; other formats still parse."
              actions={
                <button
                  disabled={uploading}
                  onClick={() => {
                    const f = new FormData();
                    f.append("use_sample", "true");
                    start(f);
                  }}
                  className="flex items-center gap-2 rounded-md bg-fg px-4 py-2.5 text-sm font-medium text-ink transition-colors hover:bg-signal disabled:opacity-50"
                >
                  {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <FlaskConical className="h-4 w-4" />}
                  Try the sample log
                </button>
              }
            />
            {uploadError && <p role="alert" className="mt-3 text-sm text-ember">{uploadError}</p>}
          </section>

          <section className="panel overflow-clip" aria-labelledby="analyses-title">
            <div className="panel-head">
              <h2 id="analyses-title">Recent analyses</h2>
            </div>
            {analyses.loading && (
              <div className="space-y-px p-2">
                {[0, 1].map((i) => (
                  <div key={i} className="skeleton h-12" />
                ))}
              </div>
            )}
            {empty && <p className="px-5 py-6 text-sm text-faint">Your analyses will be listed here.</p>}
            <ul className="rows">
              {analyses.data?.slice(0, 6).map((a) => (
                <li key={a.id}>
                  <Link href={`/app/analyses/${a.id}`} className="row-link flex items-center gap-3 px-5 py-3">
                    <Pulse tone={a.status === "done" ? (a.summary?.anomalous_sessions ? "ember" : "signal") : a.status === "failed" ? "ember" : "amber"} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm">{a.name}</div>
                      <div className="truncate text-xs text-faint">
                        {fmtTime(a.created_at)} ·{" "}
                        {a.status === "done" && a.summary ? `${a.summary.lines.toLocaleString()} lines` : a.status === "failed" ? "failed" : `${a.status}…`}
                      </div>
                    </div>
                    {a.status === "done" && a.summary && (
                      <span className="font-mono text-sm text-ember">
                        {a.summary.incidents}
                        <span className="sr-only"> incidents</span>
                      </span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </>
  );
}
