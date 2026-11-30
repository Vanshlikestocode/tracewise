# Commercial evaluation: Tracewise

This is a planning document. Market figures are sourced where they're stated. Everything else is an assumption, and is labelled as one.

**Target customer.** Platform and SRE teams of 5 to 50 engineers at software companies running self-hosted or regulated workloads (fintech, health-tech, B2B SaaS in India and the EU) who can't, or won't, ship raw logs to a US observability vendor.

**Persona.** Priya, a senior SRE on a 12-person platform team. She's on call one week in four, and her alerts are line-level grep rules that either miss slow failures or page her at 3 a.m. for noise. She wants a short list of the sessions that actually went wrong, with a reason she can verify in two minutes.

**Pain point.** Failures that produce no error line: wrong order, retries, truncated work. Plus alert noise. A 2025 Catchpoint survey (reported secondhand by devops.com) has almost 70% of SREs saying on-call stress affects burnout and attrition.

**Current alternatives**
- **Grep, regex alerts and dashboards in Loki, Elastic or Splunk.** Cheap, but they only see single lines.
- **AIOps features in Datadog, New Relic and Dynatrace.** Strong, but priced per GB ingested, and they're cloud services.
- **Open-source research tools (loglizer, Drain3).** Libraries, not products: no triage loop, no accounts, no UI.

**Competitive advantage**
1. Detects order and truncation anomalies, not just rare lines.
2. Explanations are concrete ("E21 where E5 was expected, p=0.993").
3. Self-hosted, with a local LLM and secret masking before anything is stored.
4. Verdict loop for measured precision per team.

**Pricing (hypothesis to test)**
- Free self-hosted community edition: single user, batch upload.
- Team plan at about $25 per engineer per month: streaming ingestion, shared incidents, Slack alerts, verdict-driven recalibration.
- Enterprise: SSO, audit log, per-service models, support. Priced per node, not per GB, to undercut ingestion-based billing.

**Customer acquisition**
- Open-source core on GitHub plus technical write-ups (the END-token result is a good post).
- A Loghub benchmark leaderboard.
- Talks at SRE meetups and SREcon.
- An integration with the OpenTelemetry Collector, so trying it takes 5 minutes.

**First 100 customers.** Design partners from Indian fintech and SaaS platform teams (warm intros through college alumni and meetups), plus OSS users who open issues. Offer free self-hosting in exchange for anonymised verdict statistics.

**First 10,000 users.** Make the community edition the default "try it on your logs" tool. Use a hosted demo with public datasets (Loghub has 16), a Helm chart, and an OTel exporter. Content marketing around each benchmark result.

**Main operating costs.** Hosting the demo (Vercel and Neon free tiers today), CI, and GPU-free inference. The biggest cost is engineering time to support many log formats.

**Business risks**
- Big observability vendors bundle similar features.
- Per-system training means some onboarding friction.
- Accuracy on messy real logs may trail Loghub numbers.
- Enterprise sales cycles are long.

**Future features**
- Streaming mode.
- Per-service models with drift alarms.
- A supervised head trained on verdicts.
- Slack and PagerDuty routing.
- Cross-analysis incident deduplication by fingerprint.
- Root-cause hints that link incidents to deploys.
