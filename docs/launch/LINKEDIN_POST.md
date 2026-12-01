# LinkedIn launch kit: Tracewise

Status: **posted on 2026-12-01** as a document post (7-slide carousel, `assets/launch/carousel.pdf`): https://www.linkedin.com/feed/update/urn:li:activity:7533391429671219200/
The exact text that went out is in `docs/launch/linkedin_final.txt`.

Attach `assets/launch/carousel.pdf` as a document. LinkedIn renders PDFs as a swipeable carousel. Alternatively, use `assets/launch/cover.png` as a single image.

---

Most production failures don't throw an error.

A block in a distributed file system gets allocated, written to two of three replicas, and then the session just… stops. No exception. No ERROR line. Grep finds nothing.

In the public HDFS dataset I worked with, 16,838 of 575,061 sessions are broken like that, spread across 11.2 million log lines.

So I built Tracewise: a log anomaly detector that learns how sessions normally unfold, then ranks the ones that didn't.

How it works:
→ I wrote my own Drain parser, which turns 11.2M lines into 43 event templates. Secrets, IPs and ids are masked first.
→ An LSTM trained only on healthy sessions predicts each next event.
→ A PCA model scores the mix of events in a session.
→ Both scores become conformal p-values against held-out normal traffic, so either one can raise an alert on the same scale.
→ Anomalous sessions are grouped into incidents. A local LLM drafts a brief, and the brief is rejected if it cites anything it wasn't shown.

The hardest part: a next-event model can't notice something that's *missing*. If a session stops early, there's no next event to be surprised by. Adding an explicit END token to every session raised the LSTM's AUC-PR from 0.750 to 0.89 with the same data and training budget.

Results on 230,025 held-out sessions:
• 0.922 AUC-PR without labels (a supervised model that uses the labels gets 0.930)
• F1 0.816. The plain PCA baseline still edges it on F1 (0.844), and I report that as measured.

Before shipping, I had an independent review try to break it. It found real problems, including an input that could make parsing quadratic (about 45 minutes for a 4.5 MB upload). All of them are fixed and covered by tests. The same input now takes 2.6 seconds.

Stack: PyTorch for training, a hand-written numpy LSTM for serving (matches PyTorch to 6e-6, so it fits a serverless function), FastAPI, Postgres, Next.js, Vercel, Playwright.

Live demo: https://tracewise-umber.vercel.app
Code: https://github.com/Vanshlikestocode/tracewise

I'd love feedback from anyone who runs on-call. What do your logs hide that your alerts miss?

#MachineLearning #SRE #Observability #AnomalyDetection #MLOps #FastAPI #NextJS

---

## Asset checklist

| Asset | File |
|---|---|
| Cover image (1200×627) | `assets/launch/cover.png` |
| Carousel, 7 slides (1080×1350, plus PDF) | `assets/launch/carousel-1..7.png`, `assets/launch/carousel.pdf` |
| Architecture diagram | `assets/launch/architecture.png` |
| Product screenshots (live site) | `assets/screenshots/*.jpg` |

Every number in the post and slides comes from `ai-engine/artifacts/eval.json` or the dataset labels. The visuals can be regenerated with `python docs/launch/render.py`.
