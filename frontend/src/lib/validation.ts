/** Client-side signup checks. The API re-validates everything; these exist for instant feedback. */

// Deliberately simple: the server does full RFC syntax and DNS checks.
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const COMMON_DOMAINS = [
  "gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "icloud.com", "proton.me", "protonmail.com",
  "yahoo.co.in", "rediffmail.com", "live.com", "aol.com", "zoho.com",
];

function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

export function emailError(email: string): string | null {
  const v = email.trim();
  if (!v) return "Enter your email";
  if (!v.includes("@")) return "An email address needs an @";
  if (!EMAIL_SHAPE.test(v)) return "That doesn't look like a full email address (name@domain.com)";
  return null;
}

/** "jo@gmial.com" -> "jo@gmail.com" when the domain is one or two edits from a common provider. */
export function emailSuggestion(email: string): string | null {
  const [local, domain] = email.trim().toLowerCase().split("@");
  if (!local || !domain || COMMON_DOMAINS.includes(domain)) return null;
  const best = COMMON_DOMAINS.map((d) => [d, distance(domain, d)] as const).sort((a, b) => a[1] - b[1])[0];
  return best[1] > 0 && best[1] <= 2 ? `${local}@${best[0]}` : null;
}

export function passwordRules(password: string, email: string) {
  const local = email.trim().toLowerCase().split("@")[0] ?? "";
  return [
    { label: "At least 8 characters", ok: password.length >= 8 },
    { label: "A letter and a number", ok: /[a-z]/i.test(password) && /\d/.test(password) },
    { label: "Doesn't contain your email", ok: !(local.length >= 3 && password.toLowerCase().includes(local)) },
  ];
}

/** 0-4, for the strength bar only. */
export function passwordStrength(password: string): number {
  let s = 0;
  if (password.length >= 8) s++;
  if (password.length >= 12) s++;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) s++;
  if (/\d/.test(password) && /[^a-z0-9]/i.test(password)) s++;
  return s;
}
