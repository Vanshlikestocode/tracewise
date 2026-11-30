"""Log line parsing: header extraction, variable masking and Drain template mining.

Drain (He et al., ICWS 2017) routes a tokenised message through a fixed-depth tree
(token count -> leading tokens) to a small leaf of clusters, then joins the most
similar cluster or creates a new one. Implemented here directly so the state is
plain JSON and inference can run in strict match-only mode.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

WILDCARD = "<*>"

# Order matters: specific identifiers first, bare numbers last.
MASKS = [
    # Sensitive values first, so they never reach templates, the LLM prompt or the database.
    (re.compile(r"\b[a-z][a-z0-9+.-]*://\S+", re.I), "<URL>"),
    (re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+"), "<EMAIL>"),
    (re.compile(r"(?i)\bbearer\s+\S+"), "Bearer <SECRET>"),
    (
        re.compile(
            r"(?i)\b(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|authorization|auth)(\s*[=:]\s*)(\"[^\"]*\"|'[^']*'|\S+)"
        ),
        r"\1\2<SECRET>",
    ),
    # Hostnames only when the dotted name stands alone (keeps java.net.SocketException intact).
    (re.compile(r"(?<![\w.])(?:[a-z0-9-]+\.)+(?:com|net|org|dev|internal|local|cloud)(?![\w.])"), "<HOST>"),
    (re.compile(r"blk_-?\d+"), "<BLK>"),
    (re.compile(r"(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?"), "<IP>"),
    (re.compile(r"\b0x[0-9a-fA-F]+\b"), "<HEX>"),
    (re.compile(r"\b[a-z]+_\d+(?:_\d+)+\b"), "<ID>"),  # job_200811092030_0001
    (re.compile(r"\b[A-Za-z0-9_\-]{32,}\b"), "<TOKEN>"),  # long opaque ids / keys
    (re.compile(r"(?<![\w<])-?\d+(?:\.\d+)?(?![\w>])"), "<NUM>"),
]

HDFS_HEADER = re.compile(r"^(\d{6}) (\d{6}) \d+ (\w+) ([\w.$]+): (.*)$")
ISO_HEADER = re.compile(
    r"^(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2})(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?\s+"
    r"(?:\[?(TRACE|DEBUG|INFO|WARN|WARNING|ERROR|FATAL|CRITICAL)\]?\s+)?(.*)$"
)


@dataclass(slots=True)
class LogRecord:
    ts: datetime | None
    level: str | None
    content: str


def parse_header(line: str) -> LogRecord:
    """Split a raw line into timestamp, level and message. Unknown formats keep the whole line."""
    if m := HDFS_HEADER.match(line):
        ts = datetime.strptime(m[1] + m[2], "%y%m%d%H%M%S")
        return LogRecord(ts, m[3], f"{m[4]}: {m[5]}")
    if m := ISO_HEADER.match(line):
        ts = datetime.fromisoformat(m[1].replace(" ", "T"))
        return LogRecord(ts, m[2], m[3])
    return LogRecord(None, None, line)


def mask(content: str) -> str:
    for pattern, token in MASKS:
        content = pattern.sub(token, content)
    return content


def _has_digit(token: str) -> bool:
    return any(c.isdigit() for c in token)


class Drain:
    """Fixed-depth parse tree. Cluster ids are stable list indices starting at 1."""

    def __init__(self, depth: int = 4, sim_threshold: float = 0.5, max_children: int = 100, max_leaf: int | None = None):
        if depth < 3:
            raise ValueError("depth must be >= 3")
        self.depth = depth
        self.sim_threshold = sim_threshold
        self.max_children = max_children
        # Bounds the per-line scan: a full leaf merges into its closest cluster instead of growing.
        self.max_leaf = max_leaf
        self.templates: list[list[str]] = []  # templates[cid - 1]
        self.counts: list[int] = []
        self.tree: dict = {}
        self._cache: dict[str, int | None] = {}

    # --- tree navigation -------------------------------------------------
    def _leaf(self, tokens: list[str], create: bool) -> list[int] | None:
        node = self.tree.setdefault(str(len(tokens)), {}) if create else self.tree.get(str(len(tokens)))
        if node is None:
            return None
        for token in tokens[: self.depth - 2]:
            key = WILDCARD if _has_digit(token) else token
            if key not in node:
                if not create:
                    key = WILDCARD
                    if key not in node:
                        return None
                elif len(node) >= self.max_children:
                    key = WILDCARD
            node = node.setdefault(key, {}) if create else node[key]
        if create:
            node.setdefault("__leaf__", [])
        return node.get("__leaf__")

    @staticmethod
    def _similarity(template: list[str], tokens: list[str]) -> tuple[float, int]:
        same = sum(1 for a, b in zip(template, tokens) if a == b)
        wild = sum(1 for a in template if a == WILDCARD)
        return same / len(tokens), wild

    # --- public API ------------------------------------------------------
    def add(self, content: str) -> int:
        """Learn mode: return the cluster id, creating or generalising a template."""
        tokens = content.split() or [""]
        leaf = self._leaf(tokens, create=True)
        best, best_key = None, (-1.0, -1)
        for cid in leaf:
            key = self._similarity(self.templates[cid - 1], tokens)
            if key > best_key:
                best, best_key = cid, key
        leaf_full = self.max_leaf is not None and len(leaf) >= self.max_leaf
        if best is not None and (best_key[0] >= self.sim_threshold or leaf_full):
            tpl = self.templates[best - 1]
            self.templates[best - 1] = [a if a == b else WILDCARD for a, b in zip(tpl, tokens)]
            self.counts[best - 1] += 1
            self._cache.clear()
            return best
        self.templates.append(tokens)
        self.counts.append(1)
        cid = len(self.templates)
        leaf.append(cid)
        return cid

    def match(self, content: str) -> int | None:
        """Inference mode: exact match on every non-wildcard token, never mutates the tree."""
        if content in self._cache:
            return self._cache[content]
        tokens = content.split() or [""]
        leaf = self._leaf(tokens, create=False) or []
        found = None
        for cid in leaf:
            tpl = self.templates[cid - 1]
            if all(a == WILDCARD or a == b for a, b in zip(tpl, tokens)):
                found = cid
                break
        if len(self._cache) < 200_000:
            self._cache[content] = found
        return found

    def template(self, cid: int) -> str:
        return " ".join(self.templates[cid - 1])

    def __len__(self) -> int:
        return len(self.templates)

    # --- persistence -----------------------------------------------------
    def to_dict(self) -> dict:
        return {
            "depth": self.depth,
            "sim_threshold": self.sim_threshold,
            "max_children": self.max_children,
            "templates": [" ".join(t) for t in self.templates],
            "counts": self.counts,
        }

    @classmethod
    def from_dict(cls, data: dict) -> Drain:
        d = cls(data["depth"], data["sim_threshold"], data["max_children"])
        # Rebuild the tree by re-inserting templates in id order; wildcards route the same way.
        for tpl, count in zip(data["templates"], data["counts"]):
            tokens = tpl.split() or [""]
            leaf = d._leaf(tokens, create=True)
            d.templates.append(tokens)
            d.counts.append(count)
            leaf.append(len(d.templates))
        return d

    def save(self, path: Path) -> None:
        path.write_text(json.dumps(self.to_dict(), indent=1))

    @classmethod
    def load(cls, path: Path) -> Drain:
        return cls.from_dict(json.loads(path.read_text()))
