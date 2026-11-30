import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
_tmp = tempfile.mkdtemp()
# Configure before the app module is imported.
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_tmp}/test.db")  # CI can point this at Postgres
os.environ["JWT_SECRET"] = "test-secret-not-for-production-use-0123456789"
os.environ["MAX_UPLOAD_MB"] = "5"
os.environ.setdefault("EMAIL_CHECK_DELIVERABILITY", "false")  # network-free by default; see test_email_deliverability
os.environ["OLLAMA_URL"] = "http://127.0.0.1:9"  # closed port: exercises the LLM-down path
sys.path.insert(0, str(ROOT / "ai-engine"))
sys.path.insert(0, str(ROOT / "backend"))
