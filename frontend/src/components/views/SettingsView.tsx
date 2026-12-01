"use client";

import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import { LogOut } from "lucide-react";
import { token, type Health, type User } from "@/lib/api";
import { ErrorState, PageHeader, useApi } from "../AppShell";
import { Pulse } from "../motion";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-4 border-b border-line/60 px-6 py-4 last:border-0">
      <span className="w-40 text-sm text-faint">{label}</span>
      <span className="min-w-0 flex-1 text-sm">{children}</span>
    </div>
  );
}

export function SettingsView() {
  const router = useRouter();
  const me = useApi<User>("/api/auth/me");
  const health = useApi<Health>("/api/health");
  return (
    <>
      <PageHeader title="Settings" meta={<span>Your account and how this workspace runs</span>} />
      {me.error && <ErrorState message={me.error} retry={me.reload} />}
      <motion.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="panel max-w-3xl overflow-clip">
        <h2 className="panel-head">Account</h2>
        <Row label="Name">{me.data?.name ?? "…"}</Row>
        <Row label="Email">{me.data?.email ?? "…"}</Row>
        <Row label="Member since">{me.data ? new Date(me.data.created_at).toLocaleDateString() : "…"}</Row>
        <Row label="Session">
          <button
            onClick={() => {
              token.clear();
              router.push("/login");
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-line px-3 py-1.5 text-muted hover:border-ember/40 hover:text-ember"
          >
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </Row>
      </motion.section>

      <motion.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08 }} className="panel mt-6 max-w-3xl overflow-clip">
        <h2 className="panel-head">System</h2>
        <Row label="Server">
          <span className="flex items-center gap-2">
            <Pulse tone={health.data ? "signal" : health.error ? "ember" : "faint"} />
            {health.data ? "Connected" : health.error ? "Unreachable" : "…"}
          </span>
        </Row>
        <Row label="Anomaly model">
          {health.data ? (
            <span className="flex items-center gap-2">
              <Pulse tone={health.data.model.loaded ? "signal" : "ember"} />
              {health.data.model.loaded
                ? `loaded · ${health.data.model.templates} templates · threshold ${health.data.model.threshold?.toFixed(2)}`
                : health.data.model.error}
            </span>
          ) : (
            "…"
          )}
        </Row>
        <Row label="Local LLM (Ollama)">
          {health.data ? (
            <span className="flex flex-wrap items-center gap-2">
              <Pulse tone={health.data.llm.reachable ? "signal" : "amber"} />
              {health.data.llm.reachable ? (
                <>
                  reachable · <span className="font-mono">{health.data.llm.model}</span>{" "}
                  {health.data.llm.model_available ? "ready" : "not pulled (run ollama pull)"}
                </>
              ) : (
                <>
                  not connected on this deployment. Briefs use the rule-based explainer; self-host with{" "}
                  <code className="rounded bg-raised px-1.5 py-0.5 font-mono">ollama serve</code> for LLM briefs
                </>
              )}
            </span>
          ) : (
            "…"
          )}
        </Row>
        <Row label="Data handling">
          Logs are processed by this Tracewise server and never sent to a third-party AI API. IPs, emails, URLs, hostnames and
          secrets are masked before templates are stored or shown to the LLM.
        </Row>
      </motion.section>
    </>
  );
}
