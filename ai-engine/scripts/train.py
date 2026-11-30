"""Train and evaluate Tracewise on Loghub HDFS_v1.

Protocol
- Templates are mined on the first 60% of log lines only; later lines are matched in
  inference mode, so unseen templates in the test period are a real signal, not leakage.
- Sessions (one per block id) are ordered by first appearance: 50% train, 10% validation,
  40% test. The LSTM and the baselines see only *normal* training sessions.
- Each detector's threshold is chosen to maximise F1 on validation, then frozen for test.

Usage: python ai-engine/scripts/train.py --data data/raw [--epochs 8]
"""

from __future__ import annotations

import argparse
import csv
import json
import pickle
import random
import re
import sys
import time
from pathlib import Path

import numpy as np
import torch
from sklearn.ensemble import IsolationForest
from sklearn.linear_model import LogisticRegression

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from tracewise_engine import model as M  # noqa: E402
from tracewise_engine.parser import Drain, mask, parse_header  # noqa: E402

ART = ROOT / "artifacts"
BLK = re.compile(r"blk_-?\d+")


def parse_corpus(log_path: Path, cache: Path) -> tuple[Drain, dict[str, list[int]], list[str]]:
    if cache.exists():
        with cache.open("rb") as f:
            return pickle.load(f)
    n_lines = sum(1 for _ in log_path.open("rb"))
    learn_until = int(n_lines * 0.6)
    drain = Drain()
    sessions: dict[str, list[int]] = {}
    order: list[str] = []
    t0 = time.time()
    with log_path.open(encoding="utf-8", errors="replace") as f:
        for i, line in enumerate(f):
            rec = parse_header(line.rstrip("\n"))
            content = mask(rec.content)
            cid = drain.add(content) if i < learn_until else drain.match(content)
            ev = cid if cid is not None else -1  # -1 = unseen, remapped below
            for blk in dict.fromkeys(BLK.findall(line)):
                if blk not in sessions:
                    sessions[blk] = []
                    order.append(blk)
                sessions[blk].append(ev)
            if i % 1_000_000 == 0:
                print(f"  {i:>9,} lines  {len(drain)} templates  {time.time() - t0:.0f}s", flush=True)
    unseen = len(drain) + 1
    for k, seq in sessions.items():
        sessions[k] = [unseen if e == -1 else e for e in seq]
    print(f"parsed {n_lines:,} lines in {time.time() - t0:.0f}s -> {len(drain)} templates, {len(sessions):,} sessions")
    result = (drain, sessions, order)
    with cache.open("wb") as f:
        pickle.dump(result, f)
    return result


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, default=Path("data/raw"))
    ap.add_argument("--epochs", type=int, default=30)
    ap.add_argument("--max-train", type=int, default=0, help="cap normal training sessions (0 = all)")
    args = ap.parse_args()
    torch.manual_seed(0)
    random.seed(0)
    ART.mkdir(exist_ok=True)
    processed = args.data.parent / "processed"
    processed.mkdir(exist_ok=True)

    drain, sessions, order = parse_corpus(args.data / "HDFS.log", processed / "sessions.pkl")
    labels = {}
    with (args.data / "preprocessed" / "anomaly_label.csv").open() as f:
        for row in csv.DictReader(f):
            labels[row["BlockId"]] = int(row["Label"] == "Anomaly")
    order = [b for b in order if b in labels]
    n = len(order)
    splits = {"train": order[: n // 2], "val": order[n // 2 : int(n * 0.6)], "test": order[int(n * 0.6) :]}
    seqs = {k: [sessions[b] for b in v] for k, v in splits.items()}
    ys = {k: np.array([labels[b] for b in v]) for k, v in splits.items()}
    for k in splits:
        print(f"{k}: {len(splits[k]):,} sessions, {ys[k].mean():.2%} anomalous")

    train_normal = [s for s, y in zip(seqs["train"], ys["train"]) if y == 0]
    if args.max_train:
        train_normal = random.sample(train_normal, min(args.max_train, len(train_normal)))
    V = len(drain)
    device = "mps" if torch.backends.mps.is_available() else "cpu"
    results = {}

    # --- DeepLog ---------------------------------------------------------
    net = M.DeepLog(V)
    t0 = time.time()
    losses = M.train(net, train_normal, epochs=args.epochs, device=device)
    train_s = time.time() - t0
    net.cpu()

    def deeplog_scores(split):
        return np.array([float(x.max()) for x in M.score_sessions(net, seqs[split])])

    def evaluate(val_s, test_s, val_y=ys["val"]) -> dict:
        t, vf1 = M.best_threshold(val_s, val_y)
        return {
            "threshold": float(t),
            "val_f1": round(vf1, 4),
            "test": M.metrics((test_s > t).astype(int), ys["test"]),
            "test_auc_pr": round(M.auc_pr(test_s, ys["test"]), 4),
        }

    lstm_val = deeplog_scores("val")
    t1 = time.time()
    lstm_test = deeplog_scores("test")
    score_s = time.time() - t1
    results["deeplog_lstm"] = evaluate(lstm_val, lstm_test) | {
        "train_seconds": round(train_s, 1),
        "test_scoring_seconds": round(score_s, 2),
        "test_sessions_per_second": round(len(seqs["test"]) / score_s),
        "epoch_losses": [round(x, 5) for x in losses],
    }
    print("deeplog", results["deeplog_lstm"], flush=True)
    M.save(net, ART / "deeplog.pt")
    M.export_numpy(net, ART / "deeplog.npz")
    drain.save(ART / "drain.json")

    # --- count-vector baselines -----------------------------------------
    C = {k: M.count_matrix(v, V) for k, v in seqs.items()}
    Ctrain = M.count_matrix(train_normal, V)
    pca = M.PCADetector().fit(Ctrain)
    pca.save(ART / "pca.npz")
    pca_val, pca_test = pca.score(C["val"]), pca.score(C["test"])
    results["pca_spe"] = evaluate(pca_val, pca_test)
    forest = IsolationForest(n_estimators=200, random_state=0).fit(
        Ctrain[np.random.default_rng(0).choice(len(Ctrain), min(len(Ctrain), 100_000), replace=False)]
    )
    results["isolation_forest"] = evaluate(-forest.score_samples(C["val"]), -forest.score_samples(C["test"]))
    rule = np.array([int(V + 1 in s) for s in seqs["test"]])
    results["unseen_template_rule"] = {"test": M.metrics(rule, ys["test"])}

    # --- production detector: conformal fusion of LSTM + PCA --------------
    # Half of the validation *normal* sessions calibrate each detector's p-values;
    # the rest of validation (all its anomalies included) picks the threshold.
    normal_idx = np.flatnonzero(ys["val"] == 0)
    np.random.default_rng(0).shuffle(normal_idx)
    cal = normal_idx[: len(normal_idx) // 2]
    held = np.setdiff1d(np.arange(len(ys["val"])), cal)
    fusion = M.Fusion(lstm_val[cal], pca_val[cal])
    fusion.save(ART / "calibration.npz")
    fused_val = fusion.score(lstm_val[held], pca_val[held])
    fused_test = fusion.score(lstm_test, pca_test)
    results["tracewise_fused"] = evaluate(fused_val, fused_test, ys["val"][held]) | {"calibration_sessions": len(cal)}
    thr = results["tracewise_fused"]["threshold"]

    # --- reference only: supervised model that needs labels Tracewise does not assume
    sup = LogisticRegression(max_iter=2000, class_weight="balanced").fit(np.log1p(C["train"]), ys["train"])
    results["supervised_reference"] = evaluate(
        sup.predict_proba(np.log1p(C["val"]))[:, 1], sup.predict_proba(np.log1p(C["test"]))[:, 1]
    ) | {"note": "trained on labelled anomalies; shown as an upper reference, not used in the product"}
    for k, v in results.items():
        print(k, v.get("test"), v.get("test_auc_pr"), flush=True)

    def pr_curve(scores):
        y_sorted = ys["test"][np.argsort(-scores)]
        tp = np.cumsum(y_sorted)
        prec, rec = tp / np.arange(1, len(y_sorted) + 1), tp / y_sorted.sum()
        pts = np.unique(np.geomspace(1, len(y_sorted), 160).astype(int) - 1)
        return [{"recall": round(float(rec[i]), 4), "precision": round(float(prec[i]), 4)} for i in pts]

    pr_curves = {"tracewise_fused": pr_curve(fused_test), "deeplog_lstm": pr_curve(lstm_test), "pca_spe": pr_curve(pca_test)}

    meta = {
        "dataset": "Loghub HDFS_v1 (CC-BY-4.0)",
        "session_regex": BLK.pattern,
        "threshold": thr,
        "position_threshold": fusion.position_threshold(thr),
        "n_templates": V,
        "window": net.window,
        "device_trained": device,
        "splits": {k: {"sessions": len(v), "anomaly_rate": round(float(ys[k].mean()), 4)} for k, v in splits.items()},
        "train_normal_sessions": len(train_normal),
        "templates_mined_on": "first 60% of lines",
        "trained_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
    }
    (ART / "meta.json").write_text(json.dumps(meta, indent=2))
    (ART / "eval.json").write_text(json.dumps({"meta": meta, "results": results, "pr_curves": pr_curves}, indent=2))

    # --- demo sample: real test-period sessions, ~3% anomalous ---------
    rng = random.Random(7)
    test_blocks = splits["test"]
    anom = [b for b in test_blocks if labels[b]]
    norm = [b for b in test_blocks if not labels[b]]
    pick = set(rng.sample(anom, 40) + rng.sample(norm, 1300))
    out = ROOT / "samples"
    out.mkdir(exist_ok=True)
    kept = []
    with (args.data / "HDFS.log").open(encoding="utf-8", errors="replace") as f:
        for line in f:
            if any(b in pick for b in BLK.findall(line)):
                kept.append(line)
    (out / "hdfs_sample.log").write_text("".join(kept))
    with (out / "hdfs_sample_labels.csv").open("w") as f:
        f.write("BlockId,Label\n" + "".join(f"{b},{'Anomaly' if labels[b] else 'Normal'}\n" for b in sorted(pick)))
    print(f"wrote demo sample: {len(kept):,} lines, {len(pick)} sessions")


if __name__ == "__main__":
    main()
