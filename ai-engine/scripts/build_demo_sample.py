"""Precompute the sample analysis that every live-demo workspace starts with.

Run after retraining:  python ai-engine/scripts/build_demo_sample.py
tests/test_api.py::test_precomputed_demo_sample_matches_the_model fails if it goes stale.
"""

import io
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "ai-engine"), str(ROOT / "backend")]

from app.main import SAMPLE_LOG, SAMPLE_RESULT, engine, slim_sample  # noqa: E402

result = slim_sample(engine().analyze(io.StringIO(SAMPLE_LOG.read_text())))
SAMPLE_RESULT.write_text(json.dumps(result, separators=(",", ":")))
print(
    f"wrote {SAMPLE_RESULT.relative_to(ROOT)}: {SAMPLE_RESULT.stat().st_size / 1024:.0f} KB, {len(result['incidents'])} incidents, {len(result['sessions'])} sessions"
)
