"""End-to-end analysis of an uploaded log: parse -> sessionise -> score -> cluster into incidents."""

from __future__ import annotations

import hashlib
import json
import re
import time
from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from . import core as M
from .parser import Drain, mask, parse_header

DEFAULT_ARTIFACTS = Path(__file__).resolve().parents[1] / "artifacts"
WINDOW_LINES = 50  # lines without a session key are grouped into fixed windows

# Hard bounds so a crafted upload cannot blow up CPU, memory or the stored JSON.
MAX_LINES = 300_000
MAX_SESSIONS = 100_000
MAX_KEYS_PER_LINE = 4
MAX_LINE_CHARS = 8192  # longer lines are truncated before parsing
MAX_NOVEL_TEMPLATES = 100  # beyond this, unseen lines share one "N0" bucket
NOVEL_MAX_LEAF = 16
MAX_STORED_ANOMALOUS = 300
MAX_STORED_NORMAL = 200
MAX_INCIDENTS = 200
MAX_FLAGS = 20
MAX_EXPLAINED_FLAGS = 5  # flags that get the model's top-3 expectations


class AnalysisTooLarge(ValueError):
    """The input exceeds a hard limit; the message is safe to show the user."""


@dataclass
class Engine:
    drain: Drain
    net: M.NumpyDeepLog
    pca: M.PCADetector
    fusion: M.Fusion
    meta: dict

    @classmethod
    def load(cls, artifacts: Path = DEFAULT_ARTIFACTS) -> Engine:
        return cls(
            Drain.load(artifacts / "drain.json"),
            M.NumpyDeepLog.load(artifacts / "deeplog.npz"),
            M.PCADetector.load(artifacts / "pca.npz"),
            M.Fusion.load(artifacts / "calibration.npz"),
            json.loads((artifacts / "meta.json").read_text()),
        )

    @property
    def threshold(self) -> float:
        return float(self.meta["threshold"])

    def analyze(self, lines, session_regex: str | None = None, threshold: float | None = None) -> dict:
        t0 = time.perf_counter()
        thr = self.threshold if threshold is None else threshold
        key_re = re.compile(session_regex or self.meta["session_regex"])
        V = len(self.drain)
        unseen_id = V + 1
        novel = Drain(max_leaf=NOVEL_MAX_LEAF)  # clusters lines the trained parser has never seen, for display only

        seqs: dict[str, list[int]] = {}
        novel_ids: dict[str, list[int]] = {}  # session -> novel cluster id per event (0 if known)
        first_ts: dict[str, str | None] = {}
        last_ts: dict[str, str | None] = {}
        minute_lines: Counter = Counter()
        session_minute: dict[str, str] = {}
        template_counts: Counter = Counter()
        n_lines = n_unseen = n_ts = 0

        for i, raw in enumerate(lines):
            raw = raw.rstrip("\r\n")[:MAX_LINE_CHARS]
            if not raw.strip():
                continue
            n_lines += 1
            if n_lines > MAX_LINES:
                raise AnalysisTooLarge(f"Logs are limited to {MAX_LINES:,} lines per analysis")
            rec = parse_header(raw)
            content = mask(rec.content)
            cid = self.drain.match(content)
            nid = 0
            if cid is None:
                n_unseen += 1
                nid = novel.add(content) if len(novel) < MAX_NOVEL_TEMPLATES else (novel.match(content) or 0)
                cid = unseen_id
                template_counts[f"N{nid}"] += 1
            else:
                template_counts[f"E{cid}"] += 1
            ts = rec.ts.isoformat() if rec.ts else None
            if ts:
                n_ts += 1
                minute_lines[ts[:16]] += 1
            keys = list(dict.fromkeys(key_re.findall(raw)))[:MAX_KEYS_PER_LINE] or [f"window-{i // WINDOW_LINES:05d}"]
            for k in keys:
                if k not in seqs:
                    if len(seqs) >= MAX_SESSIONS:
                        raise AnalysisTooLarge(f"Logs are limited to {MAX_SESSIONS:,} sessions per analysis")
                    seqs[k], novel_ids[k], first_ts[k] = [], [], ts
                    if ts:
                        session_minute[k] = ts[:16]
                seqs[k].append(cid)
                novel_ids[k].append(nid)
                last_ts[k] = ts or last_ts.get(k)

        keys = list(seqs)
        nll = M.score_sessions(self.net, [seqs[k] for k in keys]) if keys else []
        lstm_scores = np.array([float(x.max()) for x in nll])
        counts = M.count_matrix([seqs[k] for k in keys], V)
        pca_scores = self.pca.score(counts) if keys else np.array([])
        scores = self.fusion.score(lstm_scores, pca_scores) if keys else np.array([])
        anomalous = scores > thr
        pos_thr = float(self.meta["position_threshold"])

        def label(k: str, pos: int) -> str:
            if pos == len(seqs[k]):
                return "END"
            e = seqs[k][pos]
            return f"N{novel_ids[k][pos]}" if e == unseen_id else f"E{e}"

        def expected_label(e: int) -> str:
            return "END" if e == self.net.eos else f"E{e}"

        templates = {f"E{c}": self.drain.template(c) for c in range(1, V + 1)}
        templates["END"] = "<session ends>"
        templates.update({f"N{c}": novel.template(c) for c in range(1, len(novel) + 1)})
        if n_unseen and any(0 in v for v in novel_ids.values()):
            templates["N0"] = "<other unseen lines>"

        def flags_for(idx: int, explain: bool) -> list[dict]:
            k, seq_nll = keys[idx], nll[idx]
            flags = []
            for j, pos in enumerate(np.nonzero(seq_nll > pos_thr)[0][:MAX_FLAGS]):
                expected = M.top_predictions(self.net, seqs[k][:pos], k=3) if explain and j < MAX_EXPLAINED_FLAGS else []
                flags.append(
                    {
                        "pos": int(pos),
                        "event": label(k, pos),
                        "nll": round(float(seq_nll[pos]), 3),
                        "expected": [{"event": expected_label(e), "p": round(p, 3)} for e, p in expected],
                        "kind": "order",
                    }
                )
            if not flags:
                # Sequence model saw nothing odd; explain from the count detector instead.
                for tid, resid in self.pca.explain(counts[idx]):
                    if 0 < tid <= V:
                        flags.append(
                            {"pos": None, "event": f"E{tid}", "residual": round(resid, 3), "expected": [], "kind": "count"}
                        )
            return flags

        # Every anomalous session joins an incident (cheap: no expectations computed) ...
        order = np.argsort(-scores)
        anomalous_idx = [int(i) for i in order if anomalous[i]]
        groups: dict[tuple, list[int]] = defaultdict(list)
        for idx in anomalous_idx:
            groups[tuple(sorted({f["event"] for f in flags_for(idx, explain=False)}))].append(idx)
        ranked_groups = sorted(groups.items(), key=lambda kv: (-len(kv[1]), -scores[kv[1][0]]))[:MAX_INCIDENTS]

        # ... but only a bounded set is stored in full: the top-scoring ones, one per incident, then normals.
        stored = list(dict.fromkeys([*anomalous_idx[:MAX_STORED_ANOMALOUS], *(m[0] for _, m in ranked_groups)]))
        stored += [int(i) for i in order if not anomalous[i]][:MAX_STORED_NORMAL]
        session_rows = []
        for idx in stored:
            k = keys[idx]
            flags = flags_for(idx, explain=True) if anomalous[idx] else []
            session_rows.append(
                {
                    "key": k,
                    "score": round(float(scores[idx]), 3),
                    "lstm_score": round(float(lstm_scores[idx]), 3),
                    "pca_score": round(float(pca_scores[idx]), 3),
                    "anomalous": bool(anomalous[idx]),
                    "n_events": len(seqs[k]),
                    "first_ts": first_ts[k],
                    "last_ts": last_ts[k],
                    "events": [label(k, p) for p in range(min(len(seqs[k]), 300))],
                    "flags": flags,
                }
            )

        incidents = []
        for signature, member_idx in ranked_groups:
            members = [{"key": keys[i], "score": round(float(scores[i]), 3), "first_ts": first_ts[keys[i]]} for i in member_idx]
            max_score = max(m["score"] for m in members)
            novel_involved = any(e.startswith("N") for e in signature)
            # Score is -ln(p): +1 means e times rarer than the alert threshold.
            severity = (
                "high"
                if novel_involved or len(members) >= 10 or max_score >= thr + 3
                else "medium"
                if max_score >= thr + 1
                else "low"
            )
            stamps = [m["first_ts"] for m in members if m["first_ts"]]
            incidents.append(
                {
                    # Template text, not ids: N-ids are numbered per analysis.
                    "fingerprint": hashlib.sha1(
                        "|".join(templates.get(e, e) for e in signature).encode(), usedforsecurity=False
                    ).hexdigest()[:12],
                    "signature": list(signature),
                    "title": templates.get(signature[0], "Unexpected event order") if signature else "Anomalous session",
                    "severity": severity,
                    "session_count": len(members),
                    "max_score": max_score,
                    "first_seen": min(stamps) if stamps else None,
                    "last_seen": max(stamps) if stamps else None,
                    "session_keys": [m["key"] for m in members][:200],
                }
            )

        anomalies_per_minute = Counter(session_minute[k] for k, a in zip(keys, anomalous) if a and k in session_minute)
        timeline = [
            {"minute": m, "lines": minute_lines[m], "anomalies": anomalies_per_minute.get(m, 0)} for m in sorted(minute_lines)
        ]
        top = float(np.ceil(-np.log(1 / (len(self.fusion.lstm_cal) + 1)))) + 1
        hist_counts, edges = np.histogram(np.minimum(scores, top), bins=24, range=(0, top)) if keys else ([], [0])
        anomalous_events = Counter(e for sig, m in groups.items() for e in sig for _ in m)

        return {
            "summary": {
                "lines": n_lines,
                "sessions": len(keys),
                "anomalous_sessions": int(anomalous.sum()) if keys else 0,
                "incidents": len(incidents),
                "incidents_truncated": max(0, len(groups) - MAX_INCIDENTS),
                "unseen_lines": n_unseen,
                "timestamped_lines": n_ts,
                "threshold": thr,
                "start": min((v for v in first_ts.values() if v), default=None),
                "end": max((v for v in last_ts.values() if v), default=None),
                "processing_ms": round((time.perf_counter() - t0) * 1000),
            },
            "templates": [
                {"id": t, "template": templates[t], "count": c, "flagged": anomalous_events.get(t, 0)}
                for t, c in template_counts.most_common()
            ],
            "template_dictionary": templates,
            "sessions": session_rows,
            "incidents": incidents,
            "timeline": timeline,
            "score_histogram": [
                {"from": round(float(edges[i]), 2), "count": int(c), "above_threshold": bool(edges[i + 1] > thr)}
                for i, c in enumerate(hist_counts)
            ],
        }
