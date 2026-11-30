<p align="center">
  <img src="assets/launch/cover.png" alt="Tracewise: find the incident in the noise" width="820">
</p>

<p align="center">
  <b>Log anomaly detection and incident triage.</b> Tracewise learns how a system's sessions normally unfold,<br>
  then turns millions of log lines into a short, ranked queue of incidents, each explained by the events that broke the pattern.
</p>

<p align="center">
  <a href="https://tracewise-umber.vercel.app"><b>Live demo</b></a> ·
  <a href="#evaluation">Evaluation</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#run-it-locally">Run locally</a> ·
  <a href="VERIFICATION_REPORT.md">Verification report</a>
</p>

---

## The problem

On-call engineers search logs by keyword and alert on single lines. Many real failures don't produce an error line at all. They show up as events in the wrong **order**, a step that runs twice, or a session that just **stops**. The public HDFS_v1 dataset has 11,175,629 lines across 575,061 sessions, and 16,838 of those sessions (2.93%) are anomalous. Nobody finds those by reading.

Commercial AIOps tools do this kind of detection, but they are cloud services: your logs, often full of IPs, emails and tokens, leave your network. Tracewise runs on your own infrastructure, and its optional LLM runs locally.

## What it does

| | |
|---|---|
| ![Analysis dashboard](assets/screenshots/04-analysis-dashboard.jpg) | ![Incident triage with LLM brief](assets/screenshots/05b-incident-llm-brief.jpg) |
| **Analysis dashboard**: volume vs anomalous sessions over time, score distribution against the alert threshold, incidents by severity, template statistics. | **Incident triage**: session replay with the flagged step, the model's top expectations at that step, a grounded brief from a local LLM, and status and verdict tracking. |
| ![Landing](assets/screenshots/01-landing-hero.jpg) | ![Model card](assets/screenshots/06-model-card.jpg) |
| **Landing page** with a live-scoring log stream, a scroll-driven pipeline (anime.js icon drawing), and animated results (React Bits counters). | **Model card**: precision-recall curves and every baseline, straight from the evaluation run. |

**Features**
- Upload any plain-text log, or run the bundled real HDFS sample (22,693 lines from the held-out period).
- Template mining with a hand-written Drain parser. Masking runs first and covers IPs, emails, URLs, hostnames, bearer tokens, `key=value` secrets and long opaque ids.
- Per-session scoring with a next-event LSTM plus a PCA count detector, fused through conformal p-values.
- Incidents grouped by *what broke*, with stable fingerprints, severity, and replay of a real session.
- Grounded incident briefs from a local LLM (Ollama). A brief is rejected if it cites a template it wasn't shown, or contains URLs, IPs or shell commands. In that case a rule-based brief is shown instead.
- Human-in-the-loop verdicts (real incident or false positive), with measured triage precision computed from them.
- Accounts with JWT auth, per-owner data isolation, database-backed rate limiting, and live signup validation that includes a DNS deliverability check.

## Architecture

![Architecture](assets/launch/architecture.png)

```
frontend/   Next.js 16 · React 19 · Tailwind 4 · Motion · Recharts     (Vercel)
backend/    FastAPI · SQLAlchemy · Alembic · PyJWT · scrypt              (Vercel Python / Docker)
ai-engine/  parser.py   Drain template miner + masking
            core.py     numpy LSTM forward pass, PCA detector, conformal fusion, metrics
            model.py    PyTorch training model (+ numpy export)
            pipeline.py parse -> sessionise -> score -> incidents, with hard resource bounds
            brief.py    local-LLM briefs with grounding validation and a rule-based fallback
            scripts/train.py   full training + evaluation on Loghub HDFS_v1
api/        Vercel entry point            tests/  pytest + Playwright e2e
```

### AI pipeline

1. **Parse.** Each line's header (timestamp, level) is split off, variables are masked, and the message is matched against the 43 templates mined from the first 60% of the training log. Inference runs in match-only mode, so the tree never changes and unseen lines stay visible as a signal.
2. **Sessionise.** Events are grouped by session key (the HDFS block id). Lines without a key fall into fixed windows.
3. **Sequence model.** A two-layer LSTM (embedding 32, hidden 64, window 10) trained only on *normal* sessions predicts each next event. A session's score is its most surprising step. Unlike the original DeepLog, every session ends with an explicit `END` token, so a session that stops early is as surprising as one that does something odd. That single change lifted the LSTM's AUC-PR from **0.750 to 0.89** on the same data and training budget.
4. **Count model.** PCA over TF-IDF-weighted event counts (Xu et al., SOSP 2009) scores how far a session's *mix* of events sits from normal.
5. **Conformal fusion.** The two scores live on different scales (nats and squared error), so each becomes a p-value against held-out normal sessions. The session score is `-ln(min p)`, which reads directly as "rarer than about 1 in e^score normal sessions".
6. **Incidents.** Anomalous sessions are grouped by the set of events that were flagged. Each incident keeps the model's expectations at the flagged step for explanation.

Training uses PyTorch on Apple MPS (37 s for the LSTM). Serving uses a **numpy** forward pass of the same weights, which matches PyTorch to within 6e-6, so the API ships without torch and fits a serverless function.

## Evaluation

Loghub HDFS_v1, chronological split by session first appearance: 50% train, 10% validation, 40% test (230,025 sessions, 2.47% anomalous). Templates are mined on the first 60% of lines only. Thresholds are chosen on validation and frozen for test. The table shows the numbers produced by `ai-engine/scripts/train.py` in [`eval.json`](ai-engine/artifacts/eval.json).

| Detector (test set) | Labels needed | AUC-PR | Precision | Recall | F1 |
|---|---|---:|---:|---:|---:|
| **Tracewise: LSTM + PCA, conformal fusion** | no | **0.922** | 0.910 | 0.740 | 0.816 |
| Next-event LSTM with END token | no | 0.890 | 0.901 | 0.739 | 0.812 |
| PCA residual (Xu et al. 2009) | no | 0.764 | 0.847 | 0.841 | 0.844 |
| Isolation Forest on counts | no | 0.036 | 0.060 | 0.935 | 0.112 |
| Rule: any unseen template | no | n/a | 1.000 | 0.002 | 0.004 |
| Supervised logistic regression (reference only) | **yes** | 0.930 | 0.972 | 0.804 | 0.880 |

**How to read this honestly**
- AUC-PR measures how well the incident queue is *ordered*, which is how on-call engineers use it. Here the fused detector comes within 0.008 of a supervised model that was trained on the labels.
- F1 depends on a single threshold picked on validation, which has 1.7% anomalies against 2.5% in test. On F1 the plain PCA baseline still edges ahead (0.844 vs 0.816). It's reported as measured.
- The main misses are sessions ending in a rare template (`E33`) that also appears in some normal training sessions.
- On the demo sample, 33 of the 35 sessions flagged are labelled anomalies, and 33 of the sample's 40 anomalies are flagged.

**LLM briefs** (llama3.2 via Ollama, all 9 sample incidents, 3 rounds): 27 of 27 briefs passed grounding validation on the first attempt, with a median latency of 4.9 s and a maximum of 7.1 s. The hosted demo has no LLM attached, so it uses the rule-based brief.

## Technologies

Python 3.12+ · FastAPI · SQLAlchemy 2 · Alembic · PostgreSQL (Neon) / SQLite · PyTorch 2 (training) · numpy (serving) · scikit-learn (baselines) · Ollama · Next.js 16 · React 19 · TypeScript · Tailwind CSS 4 · Vercel · Docker · GitHub Actions · Playwright · ruff · pip-audit

**Frontend libraries**, all restyled to the project palette:
- **Apache ECharts 6:** every chart. The timeline zooms by scroll and slider; the score histogram uses a log scale; the model card shows the precision-recall curves.
- **anime.js 4:** the logo line drawing itself, stage icons drawing their strokes on scroll, session-replay tokens staggering in with the flagged step pulsing, and the processing loader.
- **React Bits:** CountUp for every metric, SplitText for headlines, Magnet for the main buttons.
- **Watermelon UI:** the file-upload dropzone, and fluid tabs for the severity filter and incident status. The upload component's cloud providers were removed so no keys reach the browser.
- **Kokonut UI:** hold-to-delete instead of a confirm dialog, and the AI text-loading state while a brief is generated.
- **Sonner:** success and error toasts.
- **Motion:** layout and route transitions.

## Run it locally

**Docker (Postgres + API + web):**
```bash
docker compose up --build
```
Then open http://localhost:3000. For LLM briefs, run `ollama serve` with `llama3.2` pulled on the host.

**Without Docker:**
```bash
python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt
cd backend && ../.venv/bin/uvicorn app.main:app --port 8000      # migrations run on startup
cd frontend && npm ci && npm run dev                            # http://localhost:3000
```

**Retrain from scratch.** This needs the 186.6 MB `HDFS_v1.zip` from [Loghub on Zenodo](https://zenodo.org/records/8196385), unpacked into `data/raw`:
```bash
.venv/bin/pip install -r requirements-train.txt
.venv/bin/python ai-engine/scripts/train.py --data data/raw     # ~5 min on an M4: parse 11.2M lines, train, evaluate, export
```

### Environment

See [`.env.example`](.env.example).
- `DATABASE_URL` and `JWT_SECRET` are **required in production**. The API refuses to start without them.
- `SYNC_ANALYSIS=1` is for serverless hosts.
- `MAX_UPLOAD_MB` sets the upload limit. Vercel caps request bodies at 4.5 MB.
- `CORS_ORIGINS` is a comma-separated list.
- `OLLAMA_URL` and `OLLAMA_MODEL` configure LLM briefs.
- `EMAIL_CHECK_DELIVERABILITY` turns the DNS check on signup on or off.

## API

Interactive docs at `/docs` (OpenAPI). All routes except auth, health and model require `Authorization: Bearer <token>`. Every analysis and incident route is scoped to its owner and returns 404 for anything else.

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/signup`, `/api/auth/login` | Create an account or sign in. Rate-limited per IP and per email+IP. |
| POST | `/api/auth/validate-email` | Live signup check: syntax plus whether the domain accepts mail. |
| GET | `/api/auth/me`, `/api/health`, `/api/model` | Current user, system status and limits, evaluation report. |
| POST | `/api/analyses` | Upload a log (`file`), or `use_sample=true`. |
| GET / DELETE | `/api/analyses/{id}` | Summary, timeline, histogram, templates, incidents. |
| GET | `/api/analyses/{id}/sessions?anomalous=true` | Stored sessions with flags. |
| GET / PATCH | `/api/incidents/{id}` | Incident detail. Set `status` or `verdict`. |
| POST | `/api/incidents/{id}/brief` | Generate a grounded brief. |
| GET | `/api/overview` | Workspace totals and measured triage precision. |

## Testing

```bash
.venv/bin/ruff check . && .venv/bin/ruff format --check .
.venv/bin/python -m pytest tests -q                       # 38 tests: engine, API, security regressions
DATABASE_URL=postgresql://... .venv/bin/python -m pytest tests/test_api.py -q
cd frontend && npm run lint && npx tsc --noEmit && node --experimental-strip-types src/lib/validation.test.ts && npm run build
.venv/bin/python tests/e2e/journey.py --web http://localhost:3000   # 9-step browser journey
```

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs lint, the tests on SQLite and Postgres, dependency audits, the frontend build and the browser e2e. The full results, including the independent security review and its fixes, are in [VERIFICATION_REPORT.md](VERIFICATION_REPORT.md).

## Deployment

- **Frontend:** a Vercel project rooted at `frontend/`, with `NEXT_PUBLIC_API_URL` pointing at the API.
- **API:** a Vercel project at the repository root (`api/index.py` and `vercel.json`), backed by Neon Postgres, with `SYNC_ANALYSIS=1`. The same code also runs from the `Dockerfile`, as a non-root user with a health check.
- **Migrations on serverless** are a deploy step, not cold-start work. Before deploying a schema change, run:
  ```bash
  vercel env pull .vercel/.env.production.local --environment production
  set -a; . .vercel/.env.production.local; set +a
  cd backend && DATABASE_URL="$DATABASE_URL_UNPOOLED" ../.venv/bin/alembic upgrade head
  ```
  Docker and local runs still migrate on startup. Set `RUN_MIGRATIONS_ON_STARTUP=1` to force that on a hosted instance.

## Known limitations

- The model is trained on HDFS only. Other log formats parse, but their templates count as unseen, which makes them maximally surprising. Retraining per system is the intended workflow.
- The threshold is global. Per-service thresholds and online recalibration from verdicts aren't built yet.
- Tokens are stateless JWTs with a 12-hour lifetime. Signing out clears the browser copy, but there's no server-side revocation list.
- On serverless, each analysis must finish within 60 s, and uploads are limited to 4 MB.
- The hosted demo has no LLM attached, so briefs there use the rule-based explainer.

## Roadmap

- Online threshold recalibration from triage verdicts, and a supervised head trained on confirmed incidents.
- Streaming ingestion (OpenTelemetry logs / Kafka) instead of batch upload.
- Cross-analysis incident deduplication using the stable fingerprints.
- Per-service models with automatic template-drift detection.

## Data and license

Code: [MIT](LICENSE). The demo sample and trained artifacts are derived from **Loghub HDFS_v1** (Xu et al., SOSP 2009; Zhu et al., ISSRE 2023), [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/). Details are in [`ai-engine/samples/NOTICE.md`](ai-engine/samples/NOTICE.md).
