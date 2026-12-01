export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const TOKEN_KEY = "tracewise.token";

export type User = { id: number; email: string; name: string; created_at: string; demo?: boolean };

export type Summary = {
  lines: number;
  sessions: number;
  anomalous_sessions: number;
  incidents: number;
  unseen_lines: number;
  timestamped_lines: number;
  threshold: number;
  start: string | null;
  end: string | null;
  processing_ms: number;
};

export type Analysis = {
  id: number;
  name: string;
  status: "queued" | "running" | "done" | "failed";
  error: string | null;
  summary: Summary | null;
  created_at: string;
  finished_at: string | null;
};

export type Severity = "high" | "medium" | "low";

export type Incident = {
  id: number;
  analysis_id: number;
  fingerprint: string;
  title: string;
  severity: Severity;
  session_count: number;
  max_score: number;
  first_seen: string | null;
  last_seen: string | null;
  signature: string[];
  status: "open" | "acknowledged" | "resolved";
  verdict: "true_positive" | "false_positive" | null;
  brief: Brief | null;
};

/** An incident as listed in the cross-analysis inbox (no brief, plus its analysis name). */
export type InboxIncident = Omit<Incident, "brief"> & { analysis_name: string };

export type Brief = {
  summary: string;
  likely_cause: string;
  next_checks: string[];
  cited_templates: string[];
  source: string;
  note?: string;
  latency_ms?: number;
};

export type Flag = {
  pos: number | null;
  event: string;
  nll?: number;
  residual?: number;
  kind: "order" | "count";
  expected: { event: string; p: number }[];
};

export type Session = {
  key: string;
  score: number;
  lstm_score: number;
  pca_score: number;
  anomalous: boolean;
  n_events: number;
  first_ts: string | null;
  last_ts: string | null;
  events: string[];
  flags: Flag[];
};

export type AnalysisDetail = Analysis & {
  timeline: { minute: string; lines: number; anomalies: number }[];
  score_histogram: { from: number; count: number; above_threshold: boolean }[];
  templates: { id: string; template: string; count: number; flagged: number }[];
  incidents: Incident[];
};

export type IncidentDetail = Incident & {
  analysis_name: string;
  sessions: Session[];
  dictionary: Record<string, string>;
};

export type Overview = {
  analyses: number;
  lines: number;
  sessions: number;
  anomalous_sessions: number;
  incidents_by_severity: Partial<Record<Severity, number>>;
  incidents_by_status: Record<string, number>;
  verdicts: Record<string, number>;
  triage_precision: number | null;
};

export type Metrics = { precision: number; recall: number; f1: number; tp: number; fp: number; fn: number; tn: number };
export type ModelCard = {
  meta: Record<string, unknown> & {
    threshold: number;
    n_templates: number;
    splits: Record<string, { sessions: number; anomaly_rate: number }>;
    train_normal_sessions: number;
    trained_at: string;
    dataset: string;
  };
  results: Record<string, { test: Metrics; test_auc_pr?: number; val_f1?: number; note?: string; train_seconds?: number; test_sessions_per_second?: number }>;
  pr_curves: Record<string, { recall: number; precision: number }[]>;
};

export type Health = {
  status: string;
  model: { loaded: boolean; templates?: number; threshold?: number; error?: string };
  llm: { reachable: boolean; model: string; model_available: boolean };
  limits: { max_upload_mb: number };
};

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

export const token = {
  get: () => (typeof window === "undefined" ? null : localStorage.getItem(TOKEN_KEY)),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

// Safe to send twice: reads, plus auth calls whose repeat changes nothing (login, email check).
const RETRYABLE_POST = /^\/api\/auth\/(login|validate-email)$/;
export const NETWORK_ERROR = "Couldn't reach Tracewise. Check your connection and try again; the server may have been waking up.";

function timeoutFor(path: string, init: RequestInit): number {
  // Uploads analyse in-request and briefs wait on the LLM; everything else should be quick.
  return init.body instanceof FormData || path.endsWith("/brief") ? 120_000 : 25_000;
}

async function send(url: string, init: RequestInit, ms: number): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const t = token.get();
  if (t) headers.set("Authorization", `Bearer ${t}`);
  if (init.body && !(init.body instanceof FormData)) headers.set("Content-Type", "application/json");
  const method = (init.method ?? "GET").toUpperCase();
  const attempts = method === "GET" || RETRYABLE_POST.test(path.split("?")[0]) ? 2 : 1;
  let res: Response | undefined;
  for (let i = 0; !res; i++) {
    try {
      res = await send(`${API_URL}${path}`, { ...init, headers }, timeoutFor(path, init));
    } catch {
      // A dropped or timed-out connection (never an HTTP error): retry once if the call is safe to repeat.
      if (i + 1 >= attempts) throw new ApiError(0, NETWORK_ERROR);
      await new Promise((r) => setTimeout(r, 800));
    }
  }
  if (res.status === 401 && t) {
    token.clear();
    // Outside React, so no router here; a full reload also drops any stale in-memory state.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    if (typeof window !== "undefined" && window.location.pathname.startsWith("/app")) window.location.href = "/login";
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const list: { loc?: (string | number)[]; msg: string }[] = Array.isArray(body.detail) ? body.detail : [];
    const fields = Object.fromEntries(list.map((d) => [String(d.loc?.at(-1) ?? "form"), d.msg]));
    const detail = list.length ? list.map((d) => d.msg).join("; ") : body.detail;
    throw new ApiError(res.status, detail || `Request failed (${res.status})`, fields);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

let demoInFlight: Promise<void> | null = null;

/** One click, no sign-up: a temporary workspace with the sample log already analysed. Shared by every demo
 *  button on the page, so a second click (on any of them) joins the first request instead of making another. */
export function startDemo(): Promise<void> {
  demoInFlight ??= api<{ token: string; user: User; analysis_id: number }>("/api/auth/demo", { method: "POST" })
    .then((r) => token.set(r.token))
    .finally(() => {
      demoInFlight = null;
    });
  return demoInFlight;
}
