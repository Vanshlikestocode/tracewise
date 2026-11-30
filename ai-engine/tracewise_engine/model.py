"""Next-event sequence model (DeepLog-style, Du et al. CCS 2017): PyTorch training side.

A session is anomalous when some event is surprising given the events before it.
We score each position by its negative log-likelihood under an LSTM trained only on
normal sessions; the session score is the maximum over positions.

Unlike the original DeepLog, every session ends with an explicit END token. A pure
next-event model cannot notice an event that is *missing* at the end of a session
(nothing follows it to be surprised about); predicting END turns truncated sessions,
a common HDFS failure, into a scoreable surprise.

Serving uses core.NumpyDeepLog with weights exported by `export_numpy`; torch is only
needed to train.
"""

from __future__ import annotations

from collections import Counter

import numpy as np
import torch
from torch import nn

from .core import *  # noqa: F403  (re-export the numpy core for training scripts)
from .core import PAD, windows


class DeepLog(nn.Module):
    def __init__(self, n_templates: int, window: int = 10, emb: int = 32, hidden: int = 64, layers: int = 2):
        super().__init__()
        self.n_templates = n_templates
        self.window = window
        # ids: 0 pad, 1..n known templates, n+1 unseen, n+2 end-of-session
        self.emb = nn.Embedding(n_templates + 3, emb, padding_idx=PAD)
        self.lstm = nn.LSTM(emb, hidden, layers, batch_first=True)
        self.head = nn.Linear(hidden, n_templates + 3)  # pad and unseen are never targets

    @property
    def unseen(self) -> int:
        return self.n_templates + 1

    @property
    def eos(self) -> int:
        return self.n_templates + 2

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        out, _ = self.lstm(self.emb(x))
        return self.head(out[:, -1])

    @torch.no_grad()
    def log_softmax(self, x: np.ndarray) -> np.ndarray:
        dev = next(self.parameters()).device
        return torch.log_softmax(self(torch.from_numpy(x).to(dev)), dim=-1).cpu().numpy()

    def config(self) -> dict:
        return {
            "n_templates": self.n_templates,
            "window": self.window,
            "emb": self.emb.embedding_dim,
            "hidden": self.lstm.hidden_size,
            "layers": self.lstm.num_layers,
        }


def train(
    model: DeepLog,
    sessions: list[list[int]],
    epochs: int = 8,
    lr: float = 2e-3,
    batch: int = 256,
    device: str = "cpu",
    log=print,
) -> list[float]:
    """Train on normal sessions. Identical (history, target) pairs are merged and weighted,
    which gives the same objective as the full set at a fraction of the cost."""
    pairs: Counter = Counter()
    for seq in sessions:
        x, y = windows([*seq, model.eos], model.window)
        for xi, yi in zip(map(tuple, x), y.tolist()):
            pairs[(xi, yi)] += 1
    keys = list(pairs)
    X = torch.tensor([k[0] for k in keys])
    Y = torch.tensor([k[1] for k in keys])
    W = torch.tensor([pairs[k] for k in keys], dtype=torch.float32)
    W = W / W.sum()
    log(f"train pairs: {int(sum(pairs.values()))} total, {len(keys)} unique")

    model.to(device).train()
    opt = torch.optim.Adam(model.parameters(), lr=lr)
    ce = nn.CrossEntropyLoss(reduction="none")
    losses = []
    gen = torch.Generator().manual_seed(0)
    for epoch in range(epochs):
        perm = torch.randperm(len(keys), generator=gen)
        total = 0.0
        for i in range(0, len(keys), batch):
            idx = perm[i : i + batch]
            xb, yb, wb = X[idx].to(device), Y[idx].to(device), W[idx].to(device)
            loss = (ce(model(xb), yb) * wb).sum()
            opt.zero_grad()
            loss.backward()
            opt.step()
            total += loss.item()
        losses.append(total)
        log(f"epoch {epoch + 1}/{epochs} weighted nll {total:.4f}")
    model.eval()
    return losses


def save(model: DeepLog, path) -> None:
    torch.save({"config": model.config(), "state": model.state_dict()}, path)


def load(path) -> DeepLog:
    blob = torch.load(path, map_location="cpu", weights_only=True)
    model = DeepLog(**blob["config"])
    model.load_state_dict(blob["state"])
    return model.eval()


def export_numpy(model: DeepLog, path) -> None:
    """Weights + config as a plain .npz for core.NumpyDeepLog (no pickle, no torch)."""
    arrays = {k: v.detach().cpu().numpy() for k, v in model.state_dict().items()}
    arrays.update({f"config.{k}": np.array(v) for k, v in model.config().items()})
    np.savez(path, **arrays)
