"""Tracewise API: upload logs, run the anomaly pipeline in the background, triage incidents."""

from __future__ import annotations

import io
import ipaddress
import json
import logging
import os
import secrets
import sys
import threading
import time
from contextlib import asynccontextmanager
from datetime import UTC, timedelta
from functools import lru_cache
from pathlib import Path
from typing import Literal

import httpx
from email_validator import EmailNotValidError, validate_email
from fastapi import BackgroundTasks, Depends, FastAPI, File, Form, HTTPException, Query, Request, UploadFile, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import delete, func, select

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "ai-engine"))

from tracewise_engine.brief import OLLAMA_MODEL, OLLAMA_URL, generate_brief  # noqa: E402
from tracewise_engine.pipeline import DEFAULT_ARTIFACTS, AnalysisTooLarge, Engine  # noqa: E402

from .auth import DUMMY_HASH, clear_attempts, client_ip, current_user, hash_password, issue_token, throttle, verify_password  # noqa: E402
from .db import HOSTED, Analysis, Incident, SessionLocal, User, now  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("tracewise")

MAX_UPLOAD_BYTES = int(os.environ.get("MAX_UPLOAD_MB", "50")) * 1024 * 1024
SAMPLE_LOG = ROOT / "ai-engine" / "samples" / "hdfs_sample.log"
# Serverless hosts freeze the process after the response, so background work never runs there.
SYNC_ANALYSIS = os.environ.get("SYNC_ANALYSIS", "").lower() in {"1", "true", "yes"}
ARTIFACTS = Path(os.environ.get("ARTIFACTS_DIR", DEFAULT_ARTIFACTS))


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Serverless: migrations are a deploy step (`alembic upgrade head`), not cold-start work. Running them
    # on every new instance added seconds to the first request and races between concurrent instances.
    if HOSTED and os.environ.get("RUN_MIGRATIONS_ON_STARTUP", "").lower() not in {"1", "true", "yes"}:
        yield
        return
    from alembic import command
    from alembic.config import Config

    cfg = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    cfg.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "migrations"))
    try:
        command.upgrade(cfg, "head")  # schema is always current before the first request
    except Exception:
        # Two cold starts can race on an empty database; the loser retries once the winner committed.
        log.warning("migration failed, retrying once", exc_info=True)
        time.sleep(1.5)
        command.upgrade(cfg, "head")
    yield


app = FastAPI(title="Tracewise API", version="1.0.0", description="Log anomaly detection and incident triage.", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in os.environ.get("CORS_ORIGINS", "http://localhost:3000").split(",") if o.strip()],
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)
STALE_AFTER = timedelta(minutes=10)


@app.middleware("http")
async def guard(request: Request, call_next):
    # Reject oversized uploads from the header, before Starlette spools the body to disk.
    if request.method == "POST" and request.url.path == "/api/analyses":
        length = request.headers.get("content-length")
        if length is None:
            return JSONResponse(status_code=411, content={"detail": "Content-Length required"})
        if not length.isdigit() or int(length) > MAX_UPLOAD_BYTES + 64 * 1024:
            return JSONResponse(status_code=413, content={"detail": f"File larger than {MAX_UPLOAD_BYTES // 2**20} MB"})
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    return response


@app.exception_handler(RequestValidationError)
async def validation_error(_: Request, exc: RequestValidationError):
    """Field errors without echoing submitted values (FastAPI's default includes passwords)."""
    detail = [
        {"loc": list(e["loc"]), "msg": str(e["msg"]).removeprefix("Value error, "), "type": e["type"]} for e in exc.errors()
    ]
    return JSONResponse(status_code=422, content={"detail": detail})


_engine_lock = threading.Lock()


@lru_cache(maxsize=1)
def engine() -> Engine:
    return Engine.load(ARTIFACTS)


# --- schemas -----------------------------------------------------------------


# DNS check that the domain can receive mail (MX, or A/AAAA fallback; null-MX domains such as
# example.com are rejected). Tests switch it off so they do not depend on the network.
CHECK_DELIVERABILITY = os.environ.get("EMAIL_CHECK_DELIVERABILITY", "true").lower() not in {"0", "false", "no"}


def normalize_email(value: str, deliverability: bool = False) -> str:
    try:
        return validate_email(value.strip(), check_deliverability=deliverability, timeout=3).normalized.lower()
    except EmailNotValidError as exc:
        raise ValueError(str(exc)) from None


class SignupIn(BaseModel):
    email: str = Field(max_length=254)
    name: str = Field(max_length=100)
    password: str = Field(max_length=128)

    @field_validator("email")
    @classmethod
    def _email(cls, v: str) -> str:
        return normalize_email(v, CHECK_DELIVERABILITY)

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v:
            raise ValueError("Enter your name")
        return v

    @field_validator("password")
    @classmethod
    def _password(cls, v: str) -> str:
        if len(v) < 8:
            raise ValueError("Use at least 8 characters")
        if not any(c.isalpha() for c in v) or not any(c.isdigit() for c in v):
            raise ValueError("Use at least one letter and one number")
        return v

    @model_validator(mode="after")
    def _password_not_email(self) -> SignupIn:
        local = self.email.split("@")[0]
        if len(local) >= 3 and local in self.password.lower():
            raise ValueError("Password must not contain your email address")
        return self


class LoginIn(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=128)

    @field_validator("email")
    @classmethod
    def _email(cls, v: str) -> str:
        return normalize_email(v)  # syntax only: never reveal whether a domain or account exists


class EmailCheckIn(BaseModel):
    email: str = Field(max_length=254)


class IncidentPatch(BaseModel):
    status: Literal["open", "acknowledged", "resolved"] | None = None
    verdict: Literal["true_positive", "false_positive"] | None = None


# Demo visitors get a throwaway account on a reserved, never-deliverable domain (RFC 2606 .invalid).
DEMO_DOMAIN = "demo.tracewise.invalid"
DEMO_TTL = timedelta(hours=24)


def is_demo(u: User) -> bool:
    return u.email.endswith("@" + DEMO_DOMAIN)


def user_out(u: User) -> dict:
    return {"id": u.id, "email": u.email, "name": u.name, "created_at": u.created_at.isoformat(), "demo": is_demo(u)}


def analysis_out(a: Analysis) -> dict:
    return {
        "id": a.id,
        "name": a.name,
        "status": a.status,
        "error": a.error,
        "summary": a.summary,
        "created_at": a.created_at.isoformat(),
        "finished_at": a.finished_at.isoformat() if a.finished_at else None,
    }


def incident_out(i: Incident) -> dict:
    return {
        k: getattr(i, k)
        for k in (
            "id",
            "analysis_id",
            "fingerprint",
            "title",
            "severity",
            "session_count",
            "max_score",
            "first_seen",
            "last_seen",
            "signature",
            "status",
            "verdict",
            "brief",
        )
    }


# --- auth --------------------------------------------------------------------


@app.post("/api/auth/signup", status_code=201)
def signup(body: SignupIn, request: Request):
    throttle(f"signup:{client_ip(request)}", limit=10, window=3600)
    email = body.email
    with SessionLocal() as db:
        if db.scalar(select(User).where(User.email == email)):
            raise HTTPException(status.HTTP_409_CONFLICT, "An account with this email already exists")
        user = User(email=email, name=body.name.strip(), password_hash=hash_password(body.password))
        db.add(user)
        db.commit()
        return {"token": issue_token(user), "user": user_out(user)}


SAMPLE_RESULT = ROOT / "ai-engine" / "samples" / "hdfs_sample.result.json"
DEMO_CAP_PER_HOUR = 300  # site-wide: caps database growth even if many addresses are used


def slim_sample(result: dict) -> dict:
    """The sample analysis as stored for a demo: only the sessions its incidents show (about a third of the size)."""
    keep = {k for inc in result["incidents"] for k in inc["session_keys"][:25]}
    return {**result, "sessions": [x for x in result["sessions"] if x["key"] in keep]}


@lru_cache(maxsize=1)
def _sample_result() -> str:
    """Precomputed sample analysis (scripts in tests keep it in sync with the model). JSON text, so every
    demo gets its own fresh copy and nothing shared can be mutated."""
    if SAMPLE_RESULT.exists():
        return SAMPLE_RESULT.read_text()
    with _engine_lock:  # fallback: compute once per process
        return json.dumps(slim_sample(engine().analyze(io.StringIO(SAMPLE_LOG.read_text()))))


def demo_throttle_key(ip: str) -> str:
    """IPv6 visitors are counted per /64, since one host usually owns the whole block."""
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return ip
    return str(ipaddress.ip_network(f"{addr}/64", strict=False)) if addr.version == 6 else ip


def _purge_expired_demos(db, limit: int = 50) -> int:
    """Bulk-delete demo workspaces older than DEMO_TTL, oldest first; never blocks the visitor."""
    try:
        cutoff = now() - DEMO_TTL
        ids = list(
            db.scalars(
                select(User.id)
                .where(User.email.like(f"%@{DEMO_DOMAIN}"), User.created_at < cutoff)
                .order_by(User.id)
                .limit(limit)
            )
        )
        if ids:
            analyses = select(Analysis.id).where(Analysis.owner_id.in_(ids))
            db.execute(delete(Incident).where(Incident.analysis_id.in_(analyses)))
            db.execute(delete(Analysis).where(Analysis.owner_id.in_(ids)))
            db.execute(delete(User).where(User.id.in_(ids)))
            db.commit()
        return len(ids)
    except Exception:
        db.rollback()
        log.exception("demo purge failed; continuing")
        return 0


@app.post("/api/auth/demo", status_code=201)
def start_demo(request: Request):
    """One click, no sign-up: a temporary workspace with the sample log already analysed."""
    throttle(f"demo:{demo_throttle_key(client_ip(request))}", limit=8, window=3600)
    throttle("demo:all", limit=DEMO_CAP_PER_HOUR, window=3600)
    result = json.loads(_sample_result())
    with SessionLocal() as db:
        _purge_expired_demos(db)
        user = User(email=f"visitor-{secrets.token_hex(6)}@{DEMO_DOMAIN}", name="Demo visitor", password_hash="!demo-no-password")  # noqa: S106 - not a hash: verify_password always rejects it, so no password login
        db.add(user)
        db.flush()
        a = Analysis(owner_id=user.id, name="Sample: HDFS cluster logs", status="done", finished_at=now())
        a.summary = result["summary"]
        a.result = {k: v for k, v in result.items() if k != "incidents"}
        db.add(a)
        db.flush()
        for inc in result["incidents"]:
            db.add(Incident(analysis_id=a.id, **inc))
        db.commit()
        return {"token": issue_token(user), "user": user_out(user), "analysis_id": a.id}


@app.post("/api/auth/validate-email")
def check_email(body: EmailCheckIn, request: Request):
    """Live signup feedback: syntax plus whether the domain accepts mail. Never says whether an account exists."""
    throttle(f"email-check:{client_ip(request)}", limit=60, window=300)
    try:
        return {"valid": True, "email": normalize_email(body.email, CHECK_DELIVERABILITY), "message": None}
    except ValueError as exc:
        return {"valid": False, "email": None, "message": str(exc)}


@app.post("/api/auth/login")
def login(body: LoginIn, request: Request):
    ip = client_ip(request)
    # Per email+IP so a stranger cannot lock someone out from elsewhere; per IP to stop spraying.
    pair = f"login:{body.email}|{ip}"
    throttle(f"login-ip:{ip}", limit=30, window=300)
    throttle(pair, limit=5, window=300)
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == body.email))
    ok = verify_password(body.password, user.password_hash if user else DUMMY_HASH)
    if user is None or not ok:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Wrong email or password")
    clear_attempts(pair)
    return {"token": issue_token(user), "user": user_out(user)}


@app.get("/api/auth/me")
def me(user: User = Depends(current_user)):
    return user_out(user)


# --- health & model ------------------------------------------------------------


@app.get("/api/health")
def health():
    try:
        e = engine()
        model = {"loaded": True, "templates": len(e.drain), "threshold": e.threshold}
    except Exception:  # report, never crash the health check; details go to the log only
        log.exception("model failed to load")
        model = {"loaded": False, "error": "model failed to load"}
    try:
        tags = httpx.get(f"{OLLAMA_URL}/api/tags", timeout=2).json()
        names = {m["name"].split(":")[0] for m in tags.get("models", [])}
        llm = {"reachable": True, "model": OLLAMA_MODEL, "model_available": OLLAMA_MODEL.split(":")[0] in names}
    except (httpx.HTTPError, ValueError):
        llm = {"reachable": False, "model": OLLAMA_MODEL, "model_available": False}
    limits = {"max_upload_mb": MAX_UPLOAD_BYTES // 2**20}
    return {"status": "ok" if model["loaded"] else "degraded", "model": model, "llm": llm, "limits": limits}


@app.get("/api/model")
def model_card():
    path = ARTIFACTS / "eval.json"
    if not path.exists():
        raise HTTPException(404, "No evaluation report; run ai-engine/scripts/train.py")
    return json.loads(path.read_text())


# --- analyses ------------------------------------------------------------------


def run_analysis(analysis_id: int, text: str) -> None:
    with SessionLocal() as db:
        a = db.get(Analysis, analysis_id)
        if a is None:
            return  # deleted before it started
        a.status = "running"
        db.commit()
        try:
            with _engine_lock:  # one heavy analysis at a time per process
                result = engine().analyze(io.StringIO(text))
            a.summary = result["summary"]
            a.result = {k: v for k, v in result.items() if k != "incidents"}
            for inc in result["incidents"]:
                db.add(Incident(analysis_id=a.id, **inc))
            a.status, a.finished_at = "done", now()
            db.commit()  # inside the try: a failed write must not leave the row "running"
            log.info("analysis %s done: %s", analysis_id, result["summary"])
            return
        except AnalysisTooLarge as exc:
            error = str(exc)
        except Exception:
            log.exception("analysis %s failed", analysis_id)
            error = f"Internal error while analysing (reference #{analysis_id})"
        db.rollback()
    with SessionLocal() as db:  # fresh session: the first may be unusable after a failed commit
        a = db.get(Analysis, analysis_id)
        if a is not None:
            a.status, a.error, a.finished_at = "failed", error, now()
            db.commit()


def expire_stale(db, a: Analysis) -> None:
    """A serverless timeout can kill a run mid-way; never leave it spinning forever."""
    created = a.created_at if a.created_at.tzinfo else a.created_at.replace(tzinfo=UTC)
    if a.status in {"queued", "running"} and now() - created > STALE_AFTER:
        a.status, a.error, a.finished_at = "failed", "Timed out before finishing; try a smaller file", now()
        db.commit()


@app.post("/api/analyses", status_code=202)
async def create_analysis(
    background: BackgroundTasks,
    file: UploadFile | None = File(None),
    use_sample: bool = Form(False),
    name: str | None = Form(None, max_length=200),
    user: User = Depends(current_user),
):
    if is_demo(user):
        throttle(f"demo-analysis:{user.id}", limit=10, window=3600)  # demo accounts cost nothing to create
    if use_sample:
        text, label = SAMPLE_LOG.read_text(), "Sample: HDFS cluster logs"
    elif file is not None:
        buf = bytearray()
        while chunk := await file.read(1024 * 1024):
            buf += chunk
            if len(buf) > MAX_UPLOAD_BYTES:
                raise HTTPException(413, f"File larger than {MAX_UPLOAD_BYTES // 2**20} MB")
        if b"\x00" in buf[:8192]:
            raise HTTPException(415, "This looks like a binary file; upload plain-text logs")
        text, label = buf.decode("utf-8", errors="replace"), file.filename or "upload.log"
    else:
        raise HTTPException(422, "Upload a log file or set use_sample=true")
    if not text.strip():
        raise HTTPException(422, "The log file is empty")
    with SessionLocal() as db:
        a = Analysis(owner_id=user.id, name=(name or label)[:200])
        db.add(a)
        db.commit()
    if SYNC_ANALYSIS:
        run_analysis(a.id, text)
        with SessionLocal() as db:
            a = db.get(Analysis, a.id)
    else:
        background.add_task(run_analysis, a.id, text)
    return analysis_out(a)


def owned_analysis(db, analysis_id: int, user: User) -> Analysis:
    a = db.get(Analysis, analysis_id)
    if a is None or a.owner_id != user.id:  # 404 either way: don't reveal other users' ids
        raise HTTPException(404, "Analysis not found")
    expire_stale(db, a)
    return a


@app.get("/api/analyses")
def list_analyses(user: User = Depends(current_user)):
    with SessionLocal() as db:
        rows = list(db.scalars(select(Analysis).where(Analysis.owner_id == user.id).order_by(Analysis.created_at.desc())))
        for a in rows:
            expire_stale(db, a)
        return [analysis_out(a) for a in rows]


@app.get("/api/analyses/{analysis_id}")
def get_analysis(analysis_id: int, user: User = Depends(current_user)):
    with SessionLocal() as db:
        a = owned_analysis(db, analysis_id, user)
        out = analysis_out(a)
        r = a.result or {}
        out.update(
            timeline=r.get("timeline", []),
            score_histogram=r.get("score_histogram", []),
            templates=r.get("templates", []),
            incidents=[incident_out(i) for i in sorted(a.incidents, key=lambda i: (-i.session_count, i.id))],
        )
        return out


@app.get("/api/analyses/{analysis_id}/sessions")
def list_sessions(
    analysis_id: int,
    anomalous: bool | None = None,
    limit: int = Query(50, ge=1, le=500),
    user: User = Depends(current_user),
):
    with SessionLocal() as db:
        a = owned_analysis(db, analysis_id, user)
        rows = (a.result or {}).get("sessions", [])
    if anomalous is not None:
        rows = [s for s in rows if s["anomalous"] == anomalous]
    return {"sessions": rows[:limit], "dictionary": (a.result or {}).get("template_dictionary", {})}


@app.delete("/api/analyses/{analysis_id}", status_code=204)
def delete_analysis(analysis_id: int, user: User = Depends(current_user)):
    with SessionLocal() as db:
        db.delete(owned_analysis(db, analysis_id, user))
        db.commit()


# --- incidents ---------------------------------------------------------------


def owned_incident(db, incident_id: int, user: User) -> Incident:
    i = db.get(Incident, incident_id)
    if i is None or i.analysis.owner_id != user.id:
        raise HTTPException(404, "Incident not found")
    return i


SEVERITY_RANK = {"high": 0, "medium": 1, "low": 2}


@app.get("/api/incidents")
def list_incidents(
    state: Literal["open", "acknowledged", "resolved"] | None = Query(None, alias="status"),
    limit: int = Query(50, ge=1, le=200),
    user: User = Depends(current_user),
):
    """Incidents across all of the user's analyses, most urgent first (the overview inbox)."""
    with SessionLocal() as db:
        q = (
            select(Incident, Analysis.name)
            .join(Analysis, Incident.analysis_id == Analysis.id)
            .where(Analysis.owner_id == user.id)
        )
        if state:
            q = q.where(Incident.status == state)
        # shortcut: loads every incident in the workspace and sorts in Python; move ordering + LIMIT into SQL if workspaces grow large
        rows = [{**incident_out(i), "analysis_name": name} for i, name in db.execute(q).all()]
    for r in rows:
        r.pop("brief")
    rows.sort(key=lambda r: (SEVERITY_RANK.get(r["severity"], 3), -r["max_score"], -r["session_count"], r["id"]))
    return rows[:limit]


@app.get("/api/incidents/{incident_id}")
def get_incident(incident_id: int, user: User = Depends(current_user)):
    with SessionLocal() as db:
        i = owned_incident(db, incident_id, user)
        result = i.analysis.result or {}
        keys = set(i.session_keys[:25])
        sessions = [s for s in result.get("sessions", []) if s["key"] in keys]
        return {
            **incident_out(i),
            "analysis_name": i.analysis.name,
            "sessions": sessions,
            "dictionary": result.get("template_dictionary", {}),
        }


@app.patch("/api/incidents/{incident_id}")
def update_incident(incident_id: int, body: IncidentPatch, user: User = Depends(current_user)):
    with SessionLocal() as db:
        i = owned_incident(db, incident_id, user)
        if body.status:
            i.status = body.status
        if body.verdict:
            i.verdict = body.verdict
        db.commit()
        return incident_out(i)


@app.post("/api/incidents/{incident_id}/brief")
def incident_brief(incident_id: int, user: User = Depends(current_user)):
    with SessionLocal() as db:
        i = owned_incident(db, incident_id, user)
        result = i.analysis.result or {}
        session = next((s for s in result.get("sessions", []) if s["key"] in set(i.session_keys)), None)
        if session is None:
            raise HTTPException(409, "No stored session for this incident")
        i.brief = generate_brief(incident_out(i), session, result.get("template_dictionary", {}))
        db.commit()
        return i.brief


# --- overview ------------------------------------------------------------------


@app.get("/api/overview")
def overview(user: User = Depends(current_user)):
    """Workspace totals plus precision measured from the user's own triage verdicts."""
    with SessionLocal() as db:
        mine = select(Analysis.id).where(Analysis.owner_id == user.id)
        analyses = db.scalar(select(func.count()).select_from(mine.subquery()))
        by_sev = dict(
            db.execute(
                select(Incident.severity, func.count()).where(Incident.analysis_id.in_(mine)).group_by(Incident.severity)
            ).all()
        )
        by_status = dict(
            db.execute(
                select(Incident.status, func.count()).where(Incident.analysis_id.in_(mine)).group_by(Incident.status)
            ).all()
        )
        verdicts = dict(
            db.execute(
                select(Incident.verdict, func.count())
                .where(Incident.analysis_id.in_(mine), Incident.verdict.is_not(None))
                .group_by(Incident.verdict)
            ).all()
        )
        lines = sessions = anomalous = 0
        for (s,) in db.execute(select(Analysis.summary).where(Analysis.owner_id == user.id, Analysis.status == "done")):
            lines += s["lines"]
            sessions += s["sessions"]
            anomalous += s["anomalous_sessions"]
    judged = verdicts.get("true_positive", 0) + verdicts.get("false_positive", 0)
    return {
        "analyses": analyses,
        "lines": lines,
        "sessions": sessions,
        "anomalous_sessions": anomalous,
        "incidents_by_severity": by_sev,
        "incidents_by_status": by_status,
        "verdicts": verdicts,
        "triage_precision": round(verdicts.get("true_positive", 0) / judged, 3) if judged else None,
    }
