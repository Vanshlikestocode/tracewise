# Interview prep: Tracewise

## 30-second pitch

I built a log anomaly detector that learns how a system's sessions normally unfold. It parses 11 million HDFS log lines into 43 templates with a Drain parser I wrote myself. It then scores each session with a next-event LSTM and a PCA count model, fused through conformal p-values, and groups anomalous sessions into incidents a person can triage. On 230,000 held-out sessions it reaches 0.922 AUC-PR without labels, close to a supervised model's 0.930. It's deployed on Vercel with Postgres, and serving runs in plain numpy so it fits a serverless function.

## 2-minute architecture walk-through

1. **Parsing.** Header split, then variable masking (secrets first), then a fixed-depth Drain tree. Templates are learned on the training period only, and inference never mutates the tree, so new message types show up as a signal instead of silently becoming "normal".
2. **Sessions.** Events are grouped by block id. Lines without a key fall into fixed windows.
3. **Two detectors.**
   - A 2-layer LSTM predicts the next event from the previous 10, including an END token. The session score is the maximum per-step negative log-likelihood.
   - PCA on TF-IDF event counts gives a residual (SPE).
4. **Fusion.** Each score becomes a conformal p-value against held-out normal sessions. The session score is `-ln(min p)`, and the threshold is frozen on validation.
5. **Incidents.** Sessions are grouped by the set of flagged events. The model's top-3 expectations at the flagged step make the alert explainable.
6. **Product.** FastAPI, Postgres, a Next.js dashboard, verdict tracking, and a grounded local-LLM brief.

## Technical questions (with the answer I'd give)

1. **Why template mining instead of feeding raw text to a model?** Log volume is huge and messages are mostly fixed text plus variables. Templates give a small, stable vocabulary (43 ids), make every alert explainable as "E21 where E5 was expected", and make the model cheap. The cost is that a parser change can shift ids, which is why the parser is versioned with the model.
2. **How does Drain work, and why did you implement it yourself?** It routes a message by token count, then by its first tokens (digits go to a wildcard child), to a small leaf of clusters, then joins the most similar template or creates a new one. I wrote it so the state is plain JSON and inference can be strictly match-only. Later I added a leaf cap after a review showed adversarial input could make it quadratic.
3. **Why did the END token matter so much?** A next-event model only scores events that happen. A truncated session, where a block is never confirmed, has nothing after the missing step, so there's nothing to be surprised about. Predicting END turns "stopped early" into a scoreable event. AUC-PR went from 0.750 to 0.89 with the same budget.
4. **Why fuse with PCA, and why conformal p-values?** They fail differently: the LSTM sees order, PCA sees the mix of events. Their raw scores are on different scales, so averaging is meaningless. A p-value against normal calibration sessions puts both on the same footing, and `min p` means either detector can raise an alert.
5. **Your F1 is lower than the PCA baseline's. Why ship it?** On-call engineers consume a ranked queue, which is what AUC-PR measures, and there fusion wins clearly (0.922 vs 0.764). F1 depends on one threshold tuned on a validation period with a different anomaly rate (1.7% vs 2.5%). I report both rather than choose the flattering one.
6. **How did you prevent leakage?** The split is chronological. Templates are mined on the first 60% of lines only. Models are trained on normal sessions from the training period. Calibration and threshold come from validation, and test is touched once.
7. **What's the supervised reference for?** It's an upper bound that shows how much is left on the table. It isn't the product, because a new system has no labels on day one. Collecting verdicts is the path to a supervised head later.
8. **Why numpy for serving?** PyTorch is too large for a serverless function. I exported the weights and wrote the LSTM forward pass myself, with the same gate order as `torch.nn.LSTM`. A test pins parity at 1e-4, and measured parity is 6e-6.
9. **How do you stop the LLM from hallucinating?** It only sees masked template text and ids. Output must be JSON, every cited id must be in its context, and anything with URLs, IPs or shell commands is rejected, because log text is attacker-controlled. On rejection a deterministic rule-based brief is shown.
10. **What did the security review find, and what was the worst issue?** Algorithmic complexity: the unseen-line clustering was quadratic, so a 4.5 MB upload could take about 45 minutes while holding a global lock. I fixed it with leaf and template caps plus hard limits on lines, sessions and stored results. The same input now takes 2.6 s.
11. **How does rate limiting work across serverless instances?** A Postgres table: each attempt is inserted, then counted. Because each request commits before counting, concurrent requests see each other, so a burst can't pass the limit. Keys are per IP and per email+IP, so nobody can lock out a stranger.
12. **How is multi-tenancy enforced?** Every analysis and incident lookup goes through an owner check that returns 404, not 403, so ids don't leak. There are tests where a second user tries GET, PATCH and DELETE.
13. **Why SYNC_ANALYSIS on Vercel?** Serverless freezes the process after the response, so background tasks never run. Analysis runs inside the request, bounded to finish well inside 60 s. Runs that die anyway are expired after 10 minutes.
14. **What does a severity of "high" mean?** Any of: a never-seen template is involved, 10 or more sessions share the deviation, or the score is 3 nats past the threshold (about 20 times rarer). It's a heuristic, and it's documented as one.
15. **How would you scale ingestion to 1 TB/day?**
    - Stream from Kafka or OTel into a template-matching service (stateless, cached by masked string).
    - Keep session state in a keyed store with TTLs.
    - Score on session close.
    - Batch LSTM inference with dedup of identical windows, which already gives a big win on HDFS.
    - Store only incidents plus sampled sessions.
16. **How would you handle a new service with different logs?** Mine templates on a quiet week, train the LSTM on its sessions, and calibrate on a held-out normal slice. Template drift (a spike in unseen lines) signals that retraining is due.
17. **What's the biggest remaining weakness?** A single global threshold, and misses on rare-but-sometimes-normal endings (E33). Next steps are verdict-driven recalibration and a supervised head.
18. **Why Postgres JSON for results instead of separate tables?** Results are written once and read as a whole document by one owner, so JSON keeps the schema small. Incidents are real rows because they're queried and updated.
19. **What did browser tests catch that unit tests didn't?** A page-transition bug where the next page rendered inside the outgoing one and then remounted, wiping any filter set in the first second. A unit test can't see that.
20. **What would you do differently?** I'd write the hostile-input tests first. The complexity bug existed from the start, and it took an adversarial review to find it.

## Trade-offs to defend

| Decision | Alternative | Why this one |
|---|---|---|
| Unsupervised + calibration | Supervised classifier | No labels on day one; supervised shown as a reference |
| LSTM window 10 | Transformer | 43 tokens and short sessions; trains in 37 s; easy to port to numpy |
| Max-NLL session score | Count of top-k misses | Continuous score, so PR curves and calibration are possible |
| Synchronous analysis on serverless | A queue plus a worker | No paid queue needed; bounded inputs keep it within 60 s |
| JWT in localStorage | httpOnly cookie | Separate API and web origins; no XSS sinks found in review; revocation listed as a limitation |

## Failure modes to mention

- Template drift after a deploy produces a burst of unseen lines and inflated alerts. Track the unseen-line ratio.
- A noisy but harmless new log line from a release floods the high-severity queue.
- Threshold drift as traffic mix changes. Calibration data has to be refreshed.
- Clock skew or missing timestamps degrade the timeline. Scoring still works on order alone.
