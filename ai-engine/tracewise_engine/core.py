"""Numpy-only inference core: no PyTorch needed to serve.

Holds the LSTM forward pass (weights exported from the PyTorch training model), the
session scorer, the PCA count detector, conformal fusion and evaluation helpers.
Keeping serving free of torch makes the API small enough for serverless hosting.
"""

from __future__ import annotations

import numpy as np

PAD = 0
UNSEEN_NLL = 30.0  # an event whose template the parser has never seen gets this score


def windows(seq: list[int], window: int) -> tuple[np.ndarray, np.ndarray]:
    """One (history, target) pair per event; history is left-padded with PAD."""
    padded = [PAD] * window + list(seq)
    x = np.array([padded[i : i + window] for i in range(len(seq))], dtype=np.int64)
    y = np.array(seq, dtype=np.int64)
    return x, y


def _sigmoid(x: np.ndarray) -> np.ndarray:
    return 0.5 * (np.tanh(0.5 * x) + 1.0)  # overflow-free


class NumpyDeepLog:
    """Forward pass of the trained next-event LSTM, matching torch.nn.LSTM gate order (i, f, g, o)."""

    def __init__(self, config: dict, weights: dict[str, np.ndarray]):
        self.n_templates = int(config["n_templates"])
        self.window = int(config["window"])
        self.layers = int(config["layers"])
        self.w = {k: v.astype(np.float32) for k, v in weights.items()}

    @property
    def unseen(self) -> int:
        return self.n_templates + 1

    @property
    def eos(self) -> int:
        return self.n_templates + 2

    def log_softmax(self, x: np.ndarray) -> np.ndarray:
        seq = self.w["emb.weight"][x]  # (B, T, E)
        for layer in range(self.layers):
            w_ih, w_hh = self.w[f"lstm.weight_ih_l{layer}"], self.w[f"lstm.weight_hh_l{layer}"]
            b = self.w[f"lstm.bias_ih_l{layer}"] + self.w[f"lstm.bias_hh_l{layer}"]
            hidden = w_hh.shape[1]
            h = np.zeros((x.shape[0], hidden), dtype=np.float32)
            c = np.zeros_like(h)
            pre = seq @ w_ih.T + b  # input projection for all steps at once
            outs = []
            for t in range(seq.shape[1]):
                g = pre[:, t] + h @ w_hh.T
                i, f, gg, o = np.split(g, 4, axis=1)
                c = _sigmoid(f) * c + _sigmoid(i) * np.tanh(gg)
                h = _sigmoid(o) * np.tanh(c)
                outs.append(h)
            seq = np.stack(outs, axis=1)
        logits = seq[:, -1] @ self.w["head.weight"].T + self.w["head.bias"]
        logits -= logits.max(axis=1, keepdims=True)
        return logits - np.log(np.exp(logits).sum(axis=1, keepdims=True))

    @classmethod
    def load(cls, path) -> NumpyDeepLog:
        z = np.load(path)
        config = {k[len("config.") :]: int(z[k]) for k in z.files if k.startswith("config.")}
        return cls(config, {k: z[k] for k in z.files if not k.startswith("config.")})


def score_sessions(model, sessions: list[list[int]], batch: int = 8192) -> list[np.ndarray]:
    """Per-position NLL for each session, length len(seq) + 1 (the last entry scores END).
    Unseen templates score UNSEEN_NLL. `model` is anything with log_softmax(np.ndarray)."""
    xs, ys = [], []
    for seq in sessions:
        x, y = windows([*seq, model.eos], model.window)
        xs.append(x)
        ys.append(y)
    if not xs:
        return []
    X, Y = np.concatenate(xs), np.concatenate(ys)
    # Score each unique window once; HDFS-like logs repeat heavily.
    keys = np.concatenate([X, Y[:, None]], axis=1)
    uniq, inverse = np.unique(keys, axis=0, return_inverse=True)
    nll_u = np.empty(len(uniq), dtype=np.float32)
    for i in range(0, len(uniq), batch):
        chunk = uniq[i : i + batch]
        logp = model.log_softmax(chunk[:, :-1])
        tgt = np.where(chunk[:, -1] == model.unseen, PAD, chunk[:, -1])
        nll = -logp[np.arange(len(chunk)), tgt]
        nll_u[i : i + batch] = np.where(chunk[:, -1] == model.unseen, UNSEEN_NLL, nll)
    nll_all = nll_u[inverse.reshape(-1)]
    return np.split(nll_all, np.cumsum([len(y) for y in ys])[:-1])


def top_predictions(model, history: list[int], k: int = 3) -> list[tuple[int, float]]:
    """What the model expected at a position: top-k template ids and probabilities."""
    padded = ([PAD] * model.window + history)[-model.window :]
    probs = np.exp(model.log_softmax(np.array([padded], dtype=np.int64))[0])
    probs[PAD] = 0
    probs[model.unseen] = 0
    top = np.argsort(-probs)[:k]
    return [(int(i), float(probs[i])) for i in top]


# --- count-vector baselines ------------------------------------------------


def count_matrix(sessions: list[list[int]], n_templates: int) -> np.ndarray:
    m = np.zeros((len(sessions), n_templates + 2), dtype=np.float32)
    for i, seq in enumerate(sessions):
        np.add.at(m[i], seq, 1)
    return m


class PCADetector:
    """Xu et al. (SOSP 2009): project counts onto the residual subspace of normal behaviour;
    the squared prediction error (SPE) is the anomaly score."""

    def __init__(self, variance: float = 0.95):
        self.variance = variance

    def fit(self, counts: np.ndarray) -> PCADetector:
        self.idf = np.log((len(counts) + 1) / (1 + (counts > 0).sum(0))) + 1
        x = counts * self.idf
        self.mean = x.mean(0)
        _, s, vt = np.linalg.svd(x - self.mean, full_matrices=False)
        ratio = np.cumsum(s**2) / max((s**2).sum(), 1e-12)
        k = int(np.searchsorted(ratio, self.variance) + 1)
        self.p = vt[:k].T
        return self

    def residual(self, counts: np.ndarray) -> np.ndarray:
        x = counts * self.idf - self.mean
        return x - x @ self.p @ self.p.T

    def score(self, counts: np.ndarray) -> np.ndarray:
        return (self.residual(counts) ** 2).sum(1)

    def explain(self, counts: np.ndarray, k: int = 3) -> list[tuple[int, float]]:
        """Template ids contributing most to one session's SPE, with signed residual
        (positive: more occurrences than normal behaviour explains)."""
        r = self.residual(counts[None])[0]
        top = np.argsort(-(r**2))[:k]
        return [(int(i), float(r[i])) for i in top if r[i] ** 2 > 1e-9]

    def save(self, path) -> None:
        np.savez(path, idf=self.idf, mean=self.mean, p=self.p, variance=self.variance)

    @classmethod
    def load(cls, path) -> PCADetector:
        z = np.load(path)
        d = cls(float(z["variance"]))
        d.idf, d.mean, d.p = z["idf"], z["mean"], z["p"]
        return d


class Fusion:
    """Turns each detector's raw score into a conformal p-value against normal calibration
    sessions, then scores a session by -log(min p). Detectors with different scales
    (NLL vs squared error) become comparable, and either one can raise an alert."""

    def __init__(self, lstm_cal: np.ndarray, pca_cal: np.ndarray):
        self.lstm_cal = np.sort(np.asarray(lstm_cal, dtype=np.float64))
        self.pca_cal = np.sort(np.asarray(pca_cal, dtype=np.float64))

    @staticmethod
    def pvalue(cal: np.ndarray, s: np.ndarray) -> np.ndarray:
        return (1 + len(cal) - np.searchsorted(cal, s, side="left")) / (len(cal) + 1)

    def score(self, lstm: np.ndarray, pca: np.ndarray) -> np.ndarray:
        lstm, pca = np.asarray(lstm, dtype=np.float64), np.asarray(pca, dtype=np.float64)
        p = np.minimum(self.pvalue(self.lstm_cal, lstm), self.pvalue(self.pca_cal, pca))
        # Raw scores break ties among sessions beyond every calibration point.
        return -np.log(p) + 1e-3 * (np.minimum(lstm, UNSEEN_NLL) / UNSEEN_NLL + pca / (pca + self.pca_cal[-1] + 1e-9))

    def position_threshold(self, fused_threshold: float) -> float:
        """LSTM NLL at which a single position alone would push a session over the threshold."""
        p = np.exp(-fused_threshold)
        return float(np.quantile(self.lstm_cal, min(max(1 - p, 0.0), 1.0)))

    def save(self, path) -> None:
        np.savez(path, lstm=self.lstm_cal, pca=self.pca_cal)

    @classmethod
    def load(cls, path) -> Fusion:
        z = np.load(path)
        return cls(z["lstm"], z["pca"])


def best_threshold(scores: np.ndarray, labels: np.ndarray) -> tuple[float, float]:
    """Threshold maximising F1 on a labelled validation split."""
    order = np.argsort(-scores)
    s, y = scores[order], labels[order]
    tp = np.cumsum(y)
    fp = np.cumsum(1 - y)
    prec = tp / np.maximum(tp + fp, 1)
    rec = tp / max(y.sum(), 1)
    f1 = 2 * prec * rec / np.maximum(prec + rec, 1e-12)
    # only consider cut points between distinct scores
    valid = np.r_[s[1:] != s[:-1], True]
    f1 = np.where(valid, f1, -1)
    i = int(f1.argmax())
    return float(s[i]), float(f1[i])


def metrics(pred: np.ndarray, labels: np.ndarray) -> dict:
    tp = int(((pred == 1) & (labels == 1)).sum())
    fp = int(((pred == 1) & (labels == 0)).sum())
    fn = int(((pred == 0) & (labels == 1)).sum())
    tn = int(((pred == 0) & (labels == 0)).sum())
    p = tp / (tp + fp) if tp + fp else 0.0
    r = tp / (tp + fn) if tp + fn else 0.0
    f1 = 2 * p * r / (p + r) if p + r else 0.0
    return {"precision": round(p, 4), "recall": round(r, 4), "f1": round(f1, 4), "tp": tp, "fp": fp, "fn": fn, "tn": tn}


def auc_pr(scores: np.ndarray, labels: np.ndarray) -> float:
    order = np.argsort(-scores)
    y = labels[order]
    tp = np.cumsum(y)
    prec = tp / np.arange(1, len(y) + 1)
    return float((prec * y).sum() / max(y.sum(), 1))
