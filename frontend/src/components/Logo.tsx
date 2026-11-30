import clsx from "clsx";

/** Solid stroke on purpose: a shared gradient id breaks when another copy of the logo is display:none.
 * Mark: a trace line that runs flat, then spikes once; the spike is the incident. */
export function Logo({ className, withText = true }: { className?: string; withText?: boolean }) {
  return (
    <span className={clsx("inline-flex items-center gap-2.5", className)}>
      <svg viewBox="0 0 32 32" className="h-7 w-7" aria-hidden>
        <rect x="1" y="1" width="30" height="30" rx="9" fill="#0e151b" stroke="#213139" />
        <path d="M5 19h7l2.5-9 3.5 13 2.5-6H27" fill="none" stroke="#7fb3b8" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="18" cy="23" r="2.2" fill="#d9702e" />
      </svg>
      {withText && <span className="font-semibold tracking-tight text-[15px]">Tracewise</span>}
    </span>
  );
}
