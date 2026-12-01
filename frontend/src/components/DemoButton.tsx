"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowRight, Loader2 } from "lucide-react";
import clsx from "clsx";
import { toast } from "sonner";
import { startDemo, token } from "@/lib/api";

/** Opens a real, temporary workspace (sample log already analysed) without signing up. */
export function DemoButton({ variant = "primary", label = "Try the live demo", className }: { variant?: "primary" | "nav" | "link"; label?: string; className?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function go() {
    if (busy) return;
    if (token.get()) {
      router.push("/app"); // already signed in (real or demo): never replace that session
      return;
    }
    setBusy(true);
    try {
      await startDemo();
      router.push("/app");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't open the demo");
      setBusy(false);
    }
  }
  const styles = {
    primary: "group inline-flex items-center gap-2 rounded-md bg-fg px-6 py-3.5 font-medium text-ink transition-colors hover:bg-signal",
    nav: "inline-flex items-center gap-2 rounded-md bg-fg px-4 py-2 font-medium text-ink transition-colors hover:bg-signal",
    link: "inline-flex min-h-11 items-center gap-1.5 px-1 font-medium text-fg underline-offset-4 hover:underline",
  }[variant];
  return (
    <button type="button" onClick={go} aria-disabled={busy} aria-busy={busy} className={clsx(styles, busy && "cursor-wait opacity-70", className)}>
      {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {busy ? "Opening the demo…" : label}
      {!busy && variant === "primary" && <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" aria-hidden />}
    </button>
  );
}
