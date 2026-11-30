# Verification report: Tracewise

Date: 2026-11-30 (IST). Machine: Apple M4, 16 GB, macOS. Every result below came from a command actually run on that date. Nothing is estimated.

## Release gate

| Gate | Status | Evidence |
|---|---|---|
| Main functionality works | PASS | 9-step browser journey on the **live** site, run twice, both passed |
| AI functionality tested | PASS | Held-out evaluation on 230,025 sessions; numpy/torch parity; LLM grounding run 27/27 |
| Frontend and backend integration | PASS | e2e against dev, against the production build with the Docker API on Postgres, and against live Vercel |
| Critical automated tests pass | PASS | 38 pytest tests (SQLite), 22 API tests (Postgres 17), client validation suite |
| Production build succeeds | PASS | `next build`, Docker image, local `vercel build` of the serverless bundle, live deploys |
| No known critical security issue | PASS | Independent review: 10 confirmed findings, all fixed, each with a regression test |
| Documentation complete | PASS | README, this report, interview prep, business case, launch kit |
| Real application tested | PASS | https://tracewise-umber.vercel.app with API https://tracewise-api.vercel.app |

## Layer 1: Code

| Command | Result |
|---|---|
| `ruff check .` (rules E, F, I, B, UP, S) | All checks passed |
| `ruff format --check .` | 19 files already formatted |
| `npm run lint` (eslint, React Compiler rules) | 0 problems |
| `npx tsc --noEmit` on a clean checkout | 0 errors. Found and fixed: the root layout relied on a type generated only by a build. |

## Layer 2: Backend (`pytest tests -q`, 38 passed in 7.4 s)

The suite covers:
- Signup, login and `/me`.
- Duplicate email (409).
- Field-level validation messages for email syntax, a missing dot, a blank name, password length, letter+digit, and a password containing the email.
- Email normalisation and case-insensitive login.
- Unauthenticated and bad-token requests (401).
- Owner isolation: another user gets 404 on GET, PATCH and DELETE of analyses and incidents.
- Upload validation: missing input (422), empty file (422), binary (415), oversize (413), unparseable content (accepted, with every line counted as unseen).
- Synchronous (serverless) mode.
- Deletion cascade.
- Overview precision computed from verdicts.

Postgres: `DATABASE_URL=postgres://… pytest tests/test_api.py` against `postgres:17-alpine` in Docker passed 22 of 22. The schema was created by Alembic (2 migrations).

## Layer 3: AI

**Evaluation** (`ai-engine/scripts/train.py`, full Loghub HDFS_v1). The split is chronological: train 287,530 sessions, validation 57,506, test 230,025. Templates were mined on the first 60% of lines only.

| Detector | AUC-PR | P | R | F1 |
|---|---:|---:|---:|---:|
| Tracewise fused (shipped) | 0.922 | 0.910 | 0.740 | 0.816 |
| LSTM + END | 0.890 | 0.901 | 0.739 | 0.812 |
| PCA (Xu 2009) | 0.764 | 0.847 | 0.841 | 0.844 |
| Isolation Forest | 0.036 | 0.060 | 0.935 | 0.112 |
| Supervised LR (reference, uses labels) | 0.930 | 0.972 | 0.804 | 0.880 |

**Iteration log.** The full logs are in `data/train_run*.log`, which is not committed.

| Run | Change | LSTM AUC-PR | LSTM F1 |
|---|---|---:|---:|
| 1 | 128 optimiser steps | 0.660 | 0.844 |
| 2 | 3,750 steps | 0.750 | 0.558 |
| 3 | + END token | 0.893 | 0.818 |
| 4 | + conformal fusion with PCA | 0.922 (fused) | 0.816 |

Other AI checks:
- **Ceiling check.** None of the 5,680 test anomalies has a sequence or count vector identical to a normal training session, so the misses are learnable, not label noise.
- **Serving parity.** The numpy LSTM matches PyTorch to a maximum |Δ log p| of 6.2e-6 over 5,000 random windows, and to 3.1e-6 per-step NLL over 20,000 real sessions. Speed is the same: 0.78 s vs 0.75 s for 20k sessions. This is pinned by `test_numpy_inference_matches_torch`.
- **Demo sample.** 1,340 sessions and 22,693 lines analysed in 0.27 s locally and 1.1 to 1.8 s on Vercel. 35 sessions flagged, 33 of them true anomalies; 33 of the 40 anomalies caught.
- **LLM briefs** (llama3.2, local Ollama). 27 of 27 accepted by grounding validation on the first attempt, median 4.9 s, maximum 7.1 s. Before a fixed seed and one retry were added, 8 of 9 passed. The rejected draft broke the JSON schema, and the fallback worked as designed.
- **Malformed and hostile input.** Empty input; binary-looking lines; foreign formats (every line unseen, so the session is flagged); a 30,000-line novel-template flood (bounded to ≤101 novel templates, under 15 s); 30,000 unique sessions (≤500 stored, <2 MB JSON); a single line with 50,000 ids (≤4 sessions); and more than 300,000 lines (rejected with a clear message).
- **Hallucination controls.**
  - Briefs that cite an id outside the prompt, cite nothing, or contain URLs, IPs or shell commands are rejected. This is tested.
  - Secrets, emails, URLs and hostnames are masked before any template is stored or prompted. This is tested.
  - Template text is fenced in the prompt as untrusted data.

## Layer 4: Frontend (Playwright, Chrome headless, `tests/e2e/journey.py`)

The journey has 9 steps:
1. The landing page renders.
2. Signup validation: an empty submit shows field errors; `gmial.com` gets the "Did you mean gmail.com" hint; `example.com` is rejected by the live DNS check; the password checklist appears.
3. Signup lands on an empty workspace.
4. A real file is uploaded (3.2 MB), producing 9 incidents.
5. The severity filter shows 5 high incidents and then all 9 again.
6. Incident replay; verdict and status persist; a brief is generated.
7. The model card and settings pages load.
8. Sign out, the route guard redirects, a wrong password shows an error, then sign-in works and the data persisted.
9. Mobile landing at 390 px.

The test fails on any unexpected console error. One deliberate 401 from the wrong-password step is allowed.

| Target | Result |
|---|---|
| Dev servers + local Ollama | passed (brief source `llm:llama3.2`) |
| Production build + Docker API on Postgres (no LLM) | passed, twice in a row |
| **Live Vercel** | passed, twice in a row. One earlier run timed out on a serverless cold start; the timeout was raised to 15 s and 2 of 2 runs passed after that. |

Bugs found by these runs and fixed:
- **Page transition state loss.** `AnimatePresence mode="wait"` rendered each new page inside the exiting one, then remounted it, which discarded any filter set in the first second and fetched data twice. Exit transitions were removed. Found by tightening the filter step to assert counts.
- **Hero layout.** Long log lines widened the grid column and squeezed the headline. Fixed with `minmax(0, …)` columns.
- **Mobile logo.** The shared SVG gradient id broke when the sidebar copy of the logo was `display:none`.
- **Upload limit copy.** The page said "50 MB" while the host caps at 4 MB. The limit is now read from `/api/health` and checked in the browser before uploading.

Screenshots in `assets/screenshots/` were captured by the journey from the live site, except `05b`, which was captured locally with Ollama.

## Layer 5: Integration

The full journey (register, log in, upload, AI scoring, storage, display, retrieval after re-login) passed on the live stack: Vercel Next.js, Vercel Python, and Neon Postgres. A `curl` smoke test on live returned: signup 201, a synchronous sample analysis finishing as `done` in 1.9 s, and an unauthenticated list returning 401.

## Layer 6: Security

| Check | Result |
|---|---|
| `pip-audit -r requirements.txt` (serving deps) | No known vulnerabilities |
| `pip-audit` (whole dev environment) | No known vulnerabilities |
| `npm audit --omit=dev` | 0 vulnerabilities |
| Secret scan (tokens, keys, private keys, DB URLs, Vercel OIDC) over every file that would be committed | none. `.env.local` and `.vercel/` are gitignored. |
| ruff `S` (bandit) rules | clean. Justified ignores are listed in `ruff.toml`. |
| Live CORS | `https://tracewise-umber.vercel.app` is allowed; a foreign origin gets 400 with no allow-origin header |
| Live rate limit | 5 wrong passwords return 401, the 6th returns 429 (shared Postgres store across instances) |
| Live validation | per-field 422 messages; the submitted password is never echoed |
| Security headers | API and web both send nosniff and frame DENY. Web also sends Referrer-Policy and Permissions-Policy. |

**Independent review.** An agent was given the code without my conclusions. It confirmed 10 findings. Every one was fixed and re-verified:

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | High | Clustering of unseen lines was quadratic: about 22 s per 8k lines, roughly 45 min projected for a 4.5 MB upload, while holding a global lock | Leaf cap (16) plus a novel-template cap (100) plus a line cap. A 90k-line flood now takes 2.6 s. |
| 2 | High | Stored results had no bound: about 13 MB of JSON from a 470 KB file; and a failed commit left the analysis stuck in "running" | Caps on sessions, keys per line, stored sessions, incidents, flags and line length. The commit moved inside the try; failures are recorded on a fresh session. |
| 3 | Medium | The login limiter could be bypassed by concurrent requests, lived in process memory, and allowed lockout of other users | A Postgres `attempts` table with insert-then-count, keyed per IP and per email+IP. Tested with a 20-request concurrent burst. |
| 4 | Medium | Login timing revealed which accounts exist (1 ms vs 23 ms); signup had no limit | A dummy scrypt verify when the email is unknown; signup limited per IP |
| 5 | Medium | Upload size was checked only after the whole body was received | A Content-Length check in middleware before parsing; 411 when the header is missing |
| 6 | Medium | LLM grounding checked ids only; secrets reached the prompt | Secret, email, URL and host masking; template text fenced in the prompt; an output filter for commands, URLs and IPs |
| 7 | Medium | `JWT_SECRET` silently fell back to a random value | The app refuses to start without `JWT_SECRET` or `DATABASE_URL` when hosted. Verified in Docker. |
| 8 | Low-Med | Analyses could get stuck after a serverless timeout | Runs older than 10 minutes are marked failed with a clear message |
| 9 | Low | Histogram threshold bin; "N?"/"E0" explanations; fingerprints using per-analysis ids | Bins use their right edge; invalid ids are filtered; fingerprints hash the template text |
| 10 | Low | Raw exception text shown to users; health check leaked paths; CORS entries not trimmed | Generic error with a reference id; a generic health error; origins trimmed |

## Layer 7: Production readiness

| Item | Result |
|---|---|
| Docker image | builds; 428 MB; no torch; runs as uid 10001; healthy on Postgres |
| Migrations | Alembic, 2 revisions, applied on startup with one retry for concurrent cold starts |
| Health check | `/api/health` reports model, LLM and limits |
| Environment validation | missing secrets abort startup in production |
| Serverless bundle | local `vercel build` from an upload-equivalent copy: Python 3.12 runtime, 508 KB function plus vendored deps, under the 500 MB limit |
| CI | `.github/workflows/ci.yml`: lint, tests on SQLite and Postgres, audits, frontend build, e2e. The workflow YAML parses; it runs on the first push. |

## Not verified or blocked

- The GitHub Actions run itself happens after the first push. Its result is recorded in the repository's Actions tab.
- LLM briefs on the hosted demo: no LLM endpoint is attached there (by design), so the rule-based brief is what hosted users see.
- Load testing beyond the hostile-input cases above was not done.

## Process note

A first cut of the API was deployed to Vercel early to probe the serverless configuration, before this verification was complete. The independent review then found issues in that build. It was replaced by the fixed build only after every layer above had passed. Future projects deploy only after the full gate passes.

## Addendum, 2026-11-30 (post-launch fixes)

**CI failures on GitHub.** There were two causes, both reproduced and fixed by running every CI job from a fresh clone with Python 3.12 before pushing.
1. The root `.gitignore` rule `data/` also matched `frontend/src/data/`, so two JSON files the landing page imports were never committed. It worked locally and on Vercel (the CLI uploads local files) but failed `tsc` on a clean checkout. The rule is now anchored as `/data/`.
2. The e2e readiness probe (`wait-on`) uses `HEAD`, and FastAPI answers 405 to `HEAD` on a GET route, so the probe would have timed out. It now uses `http-get://`. Dependabot updates are grouped so react and react-dom move together.

Result: CI on `main` passes. python, frontend and e2e are all green.

**Live login "Can't reach the Tracewise API".** The Vercel logs show the CORS preflight succeeded on a cold instance (3.5 s), and the login POST never reached Vercel: no edge or function record exists. The browser reported `net::ERR_TIMED_OUT`. That is a transient connection drop, made worse by slow cold starts. Fixes:
- The client has a 25 s timeout and retries once on network failure, only for calls that are safe to repeat (GETs, login, email check). Writes such as signup, uploads and PATCH are never sent twice.
- The error message is now user-facing rather than "Is the backend running?".
- Hosted instances no longer import or run Alembic at cold start. Migrations are a deploy step (see the README), verified against Postgres in Docker and run against Neon before this deploy (already at head).

Tests: 6 new client tests (`src/lib/api.test.ts`, added to CI). A new e2e step aborts the first login request and requires the sign-in to succeed anyway. It passes on the production build (twice) and on live.

**Vercel DDoS mitigation during testing.** Repeated live e2e runs plus an 80-request connectivity check from one IP pushed the web app to about 980 requests in an hour. Vercel's platform `sys_dos_mitigation` then served its "Security Checkpoint" to this machine's IP: 6 challenges, 3 failed by headless Chrome. The API was never challenged. The deployed build passed the full live journey once before the checkpoint started. Later live runs were blocked by the checkpoint, not by app failures. From now on, live verification is one or two runs per deploy, and CI e2e runs against local servers.

## Addendum: user-style demo walkthrough and redesign (2026-11-30)

A full walkthrough as a real user found two layout bugs that no test had covered:
1. **Incident page overflowed sideways at about 1,070 px.** It rendered 1,223 px wide, cutting off the session selector and pushing the brief panel off-screen. Two-column `fr` grids grew to fit the longest log template. All arbitrary grids now use `minmax(0, …)` tracks.
2. **Brief panel slid sideways while generating.** A decorative glow positioned outside the card made it a hidden scroll container (`overflow:hidden`), so focusing the button scrolled it 67 px. Every clip container now uses `overflow-clip`, which clips without creating a scroll container.

Both are re-checked in the browser: the document width equals the viewport, and the panel's scrollLeft stays 0.

**Redesign.** The user judged v1 "too AI made". The neon teal→violet gradients, glow blobs, grid backdrop, cursor spotlight, sparkle badge, glow shadows and italic gradient headline are all removed.
- Palette: the user's teal-ink reference (#0A0F14, #0F3D3E, #2E6F73, #7FB3B8, #EADCC8, #C6601F). Teal means healthy, burnt orange means anomaly, cream is text.
- Type: IBM Plex Sans and IBM Plex Mono.
- Shape: flat 8 px cards and 6 px controls.
- Motion stays, applied to content.

During the work, the dev server kept serving a stale stylesheet after the theme change. Turbopack's cache had to be cleared; the production build was unaffected.

**Re-verified after the redesign:** lint, `tsc`, both client test suites, the production build, the e2e twice against the production build (LLM briefs from llama3.2), and one live e2e on the redeployed site (9/9, 0 console errors). Screenshots and launch visuals were regenerated from the new UI.

## Addendum: frontend rebuilt on the user's library stack (2026-12-01)

Requested stack: React Bits, Watermelon UI, Kokonut UI, Apache ECharts and anime.js. Registry components were installed with the shadcn CLI (`components.json` registers the `@react-bits`, `@kokonutui` and `@watermelon` registries).

**Integration**
- **Charts:** all three charts moved from Recharts to tree-shaken ECharts 6 with a palette theme. Recharts was removed.
- **Counters and headlines:** CountUp, SplitText and Magnet replace the hand-written versions.
- **Upload and filters:** Watermelon's file-upload and fluid-tabs.
- **Destructive and loading states:** Kokonut's hold-to-confirm replaces `confirm()`, and Kokonut's AI text loading covers brief generation.
- **anime.js:** drives the logo, the stage icons, the session-replay stagger and pulse, and the loader. A scoped hook reverts everything on unmount and skips it all for reduced-motion users.

**Changes to third-party code**
- Watermelon's file-upload shipped S3, Cloudinary and custom-API "providers" that put API keys in the browser, plus provider instances created at module load. These were removed.
- Its extra icon libraries were replaced with lucide.
- Two React Compiler rule violations in vendored code were fixed:
  - Magnet wrote a ref during render.
  - Kokonut's AI loader called setState synchronously in an effect.
- Light-mode-only colour classes were remapped to the palette.

**Verification**
- Lint, `tsc`, both client test suites, `npm audit` (0 vulnerabilities) and the production build all pass.
- The e2e passes twice against the production build. The severity filter and incident status are now ARIA tabs, and the e2e selectors were updated to match.
- One live e2e passed on the redeployed site (9/9, 0 console errors).
- The ECharts tooltip, the tab filter (5 high-severity incidents) and the anime.js logo draw were checked in the browser.
- The backend is unchanged.
