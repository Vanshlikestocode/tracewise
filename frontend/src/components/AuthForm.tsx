"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { useRef, useState } from "react";
import { ArrowRight, Check, Eye, EyeOff, Loader2, X } from "lucide-react";
import clsx from "clsx";
import { api, ApiError, token, type User } from "@/lib/api";
import { emailError, emailSuggestion, passwordRules, passwordStrength } from "@/lib/validation";
import { Logo } from "./Logo";
import { Spotlight } from "./motion";

type Field = "name" | "email" | "password";
type DomainCheck = { state: "idle" | "checking" | "ok" | "bad"; message?: string; for?: string };

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const signup = mode === "signup";
  const [values, setValues] = useState({ name: "", email: "", password: "" });
  const [touched, setTouched] = useState<Record<Field, boolean>>({ name: false, email: false, password: false });
  const [serverErrors, setServerErrors] = useState<Partial<Record<Field | "form", string>>>({});
  const [domain, setDomain] = useState<DomainCheck>({ state: "idle" });
  const [busy, setBusy] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const checkSeq = useRef(0);

  const suggestion = signup ? emailSuggestion(values.email) : null;
  const rules = passwordRules(values.password, values.email);
  const strength = passwordStrength(values.password);

  const errors: Partial<Record<Field, string>> = {
    name: signup && !values.name.trim() ? "Enter your name" : undefined,
    email: emailError(values.email) ?? (signup && domain.state === "bad" && domain.for === values.email.trim() ? domain.message : undefined),
    password: !values.password
      ? "Enter your password"
      : signup && rules.some((r) => !r.ok)
        ? "Meet the password requirements below"
        : undefined,
  };
  const shown = (f: Field) => (touched[f] ? (serverErrors[f] ?? errors[f]) : serverErrors[f]);
  const canSubmit = !busy && !Object.values(errors).some(Boolean) && domain.state !== "checking";

  function set(f: Field, v: string) {
    setValues((s) => ({ ...s, [f]: v }));
    setServerErrors((e) => ({ ...e, [f]: undefined, form: undefined }));
    if (f === "email") setDomain({ state: "idle" });
  }

  async function checkDomain(email: string) {
    if (!signup || emailError(email)) return;
    const seq = ++checkSeq.current;
    setDomain({ state: "checking", for: email.trim() });
    try {
      const r = await api<{ valid: boolean; message: string | null }>("/api/auth/validate-email", {
        method: "POST",
        body: JSON.stringify({ email }),
      });
      if (seq === checkSeq.current) setDomain({ state: r.valid ? "ok" : "bad", message: r.message ?? undefined, for: email.trim() });
    } catch {
      if (seq === checkSeq.current) setDomain({ state: "idle" }); // API down: let the submit report it
    }
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setTouched({ name: true, email: true, password: true });
    if (!canSubmit) return;
    setBusy(true);
    setServerErrors({});
    try {
      const body = signup ? values : { email: values.email, password: values.password };
      const res = await api<{ token: string; user: User }>(`/api/auth/${mode}`, { method: "POST", body: JSON.stringify(body) });
      token.set(res.token);
      router.push("/app");
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) {
        setServerErrors(err.fields as Partial<Record<Field | "form", string>>);
      } else {
        setServerErrors({ form: err instanceof Error ? err.message : "Something went wrong" });
      }
      setBusy(false);
    }
  }

  return (
    <main className="relative grid min-h-screen place-items-center overflow-hidden px-6 py-12">
      <div className="grid-bg absolute inset-0" />
      <motion.div
        aria-hidden
        className="absolute h-[600px] w-[600px] rounded-full bg-[radial-gradient(closest-side,rgba(167,139,250,0.14),transparent)] blur-2xl"
        animate={{ rotate: 360, scale: [1, 1.1, 1] }}
        transition={{ rotate: { duration: 40, repeat: Infinity, ease: "linear" }, scale: { duration: 7, repeat: Infinity } }}
      />
      <Spotlight />
      <motion.div
        initial={{ opacity: 0, y: 30, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
        className="card relative w-full max-w-md p-9 backdrop-blur"
      >
        <Link href="/" aria-label="Tracewise home">
          <Logo />
        </Link>
        <h1 className="mt-8 font-display text-4xl">{signup ? "Create your workspace" : "Welcome back"}</h1>
        <p className="mt-2 text-sm text-muted">
          {signup ? "Upload a log and get a ranked incident queue in seconds." : "Sign in to your incident queue."}
        </p>
        <form onSubmit={submit} noValidate className="mt-8 space-y-4">
          {signup && (
            <Input
              label="Name"
              name="name"
              autoComplete="name"
              maxLength={100}
              value={values.name}
              error={shown("name")}
              onChange={(v) => set("name", v)}
              onBlur={() => setTouched((t) => ({ ...t, name: true }))}
            />
          )}
          <Input
            label="Email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            maxLength={254}
            value={values.email}
            error={shown("email")}
            status={signup && !emailError(values.email) ? domain.state : undefined}
            onChange={(v) => set("email", v)}
            onBlur={() => {
              setTouched((t) => ({ ...t, email: true }));
              checkDomain(values.email);
            }}
          >
            <AnimatePresence>
              {suggestion && (
                <motion.button
                  type="button"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  onClick={() => {
                    set("email", suggestion);
                    checkDomain(suggestion);
                  }}
                  className="mt-1.5 block text-left text-xs text-amber hover:underline"
                >
                  Did you mean <span className="font-mono">{suggestion}</span>?
                </motion.button>
              )}
            </AnimatePresence>
          </Input>
          <Input
            label="Password"
            name="password"
            type={showPw ? "text" : "password"}
            autoComplete={signup ? "new-password" : "current-password"}
            maxLength={128}
            value={values.password}
            error={shown("password")}
            onChange={(v) => set("password", v)}
            onBlur={() => setTouched((t) => ({ ...t, password: true }))}
            adornment={
              <button
                type="button"
                aria-label={showPw ? "Hide password" : "Show password"}
                onClick={() => setShowPw((s) => !s)}
                className="rounded p-1 text-faint hover:text-fg"
              >
                {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            }
          >
            {signup && (
              <div className="mt-2.5">
                <div className="flex gap-1" aria-hidden>
                  {[0, 1, 2, 3].map((i) => (
                    <motion.div
                      key={i}
                      className="h-1 flex-1 rounded-full"
                      animate={{ backgroundColor: i < strength ? ["#ff6b3d", "#ffc857", "#5eead4", "#5eead4"][strength - 1] : "#1d212b" }}
                    />
                  ))}
                </div>
                <ul className="mt-2 space-y-1 text-xs" aria-label="Password requirements">
                  {rules.map((r) => (
                    <li key={r.label} className={clsx("flex items-center gap-1.5 transition-colors", r.ok ? "text-signal" : touched.password ? "text-ember" : "text-faint")}>
                      <motion.span key={String(r.ok)} initial={{ scale: 0.4, rotate: -45 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 500, damping: 20 }}>
                        {r.ok ? <Check className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}
                      </motion.span>
                      {r.label}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Input>
          <AnimatePresence>
            {serverErrors.form && (
              <motion.p
                role="alert"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto", x: [0, -6, 6, -3, 0] }}
                exit={{ opacity: 0, height: 0 }}
                className="rounded-lg border border-ember/30 bg-ember/10 px-3 py-2 text-sm text-ember"
              >
                {serverErrors.form}
              </motion.p>
            )}
          </AnimatePresence>
          <motion.button
            whileHover={canSubmit ? { scale: 1.01 } : undefined}
            whileTap={canSubmit ? { scale: 0.98 } : undefined}
            aria-disabled={!canSubmit}
            className={clsx(
              "group flex w-full items-center justify-center gap-2 rounded-xl py-3 font-medium transition-colors",
              canSubmit ? "bg-signal text-ink" : "bg-signal/30 text-ink/70",
            )}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {signup ? "Create account" : "Sign in"}
            {!busy && <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />}
          </motion.button>
        </form>
        <p className="mt-6 text-center text-sm text-muted">
          {signup ? "Already have an account? " : "New to Tracewise? "}
          <Link href={signup ? "/login" : "/signup"} className="text-fg underline-offset-4 hover:underline">
            {signup ? "Sign in" : "Create one"}
          </Link>
        </p>
      </motion.div>
    </main>
  );
}

function Input({
  label,
  error,
  status,
  adornment,
  children,
  onChange,
  ...props
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange"> & {
  label: string;
  error?: string;
  status?: DomainCheck["state"];
  adornment?: React.ReactNode;
  children?: React.ReactNode;
  onChange: (v: string) => void;
}) {
  const id = `f-${props.name}`;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm text-muted">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          {...props}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-err` : undefined}
          className={clsx(
            "w-full rounded-xl border bg-ink/70 px-4 py-3 pr-11 outline-none transition focus:ring-4",
            error ? "border-ember/60 focus:ring-ember/10" : status === "ok" ? "border-signal/50 focus:ring-signal/10" : "border-line focus:border-signal/60 focus:ring-signal/10",
          )}
        />
        <span className="absolute right-3 top-1/2 -translate-y-1/2">
          {adornment ??
            (status === "checking" ? (
              <Loader2 className="h-4 w-4 animate-spin text-faint" aria-label="Checking domain" />
            ) : status === "ok" && !error ? (
              <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} className="block text-signal" aria-label="Domain accepts email">
                <Check className="h-4 w-4" />
              </motion.span>
            ) : null)}
        </span>
      </div>
      <AnimatePresence>
        {error && (
          <motion.p
            id={`${id}-err`}
            role="alert"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="mt-1.5 text-xs text-ember"
          >
            {error}
          </motion.p>
        )}
      </AnimatePresence>
      {children}
    </div>
  );
}
