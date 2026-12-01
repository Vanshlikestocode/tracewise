import pytest
from app.main import app
from fastapi.testclient import TestClient


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:  # runs lifespan -> migrations
        yield c


@pytest.fixture(autouse=True)
def reset_throttle(client):
    """Each test starts with clean rate-limit state (limits are per client IP, shared by all tests)."""
    from app.db import Attempt, SessionLocal

    with SessionLocal() as db:
        db.query(Attempt).delete()
        db.commit()


def auth(client, email="ana@example.com", name="Ana", password="correct-horse-7"):
    r = client.post("/api/auth/signup", json={"email": email, "name": name, "password": password})
    if r.status_code == 409:
        r = client.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code in (200, 201), r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


def test_health_and_model(client):
    h = client.get("/api/health").json()
    assert h["model"]["loaded"] and h["llm"]["reachable"] is False and h["limits"]["max_upload_mb"] == 5
    m = client.get("/api/model").json()
    assert "tracewise_fused" in m["results"] and m["pr_curves"]


def test_signup_login_me(client):
    h = auth(client, "bob@example.com", "Bob")
    assert client.get("/api/auth/me", headers=h).json()["email"] == "bob@example.com"
    assert (
        client.post("/api/auth/signup", json={"email": "BOB@example.com", "name": "B", "password": "whatever1"}).status_code
        == 409
    )
    assert client.post("/api/auth/signup", json={"email": "bad", "name": "B", "password": "whatever1"}).status_code == 422
    assert client.post("/api/auth/signup", json={"email": "c@example.com", "name": "C", "password": "short"}).status_code == 422


def test_auth_required_and_bad_tokens(client):
    assert client.get("/api/analyses").status_code == 401
    assert client.get("/api/analyses", headers={"Authorization": "Bearer nonsense"}).status_code == 401


def test_login_rate_limit(client):
    auth(client, "rl@example.com", "RL")
    for _ in range(5):
        assert client.post("/api/auth/login", json={"email": "rl@example.com", "password": "wrong-pass"}).status_code == 401
    assert client.post("/api/auth/login", json={"email": "rl@example.com", "password": "correct-horse-7"}).status_code == 429


def test_full_journey(client):
    h = auth(client)
    r = client.post("/api/analyses", data={"use_sample": "true"}, headers=h)
    assert r.status_code == 202
    aid = r.json()["id"]
    a = client.get(f"/api/analyses/{aid}", headers=h).json()  # background task already ran in TestClient
    assert a["status"] == "done" and a["summary"]["sessions"] == 1340
    assert a["incidents"] and a["timeline"] and a["score_histogram"]
    assert any(s["id"] == aid for s in client.get("/api/analyses", headers=h).json())

    sess = client.get(f"/api/analyses/{aid}/sessions?anomalous=true&limit=5", headers=h).json()
    assert 0 < len(sess["sessions"]) <= 5 and all(s["anomalous"] for s in sess["sessions"])

    iid = a["incidents"][0]["id"]
    inc = client.get(f"/api/incidents/{iid}", headers=h).json()
    assert inc["sessions"] and inc["dictionary"]
    assert (
        client.patch(f"/api/incidents/{iid}", json={"status": "acknowledged", "verdict": "true_positive"}, headers=h).json()[
            "verdict"
        ]
        == "true_positive"
    )
    assert client.patch(f"/api/incidents/{iid}", json={"status": "bogus"}, headers=h).status_code == 422
    brief = client.post(f"/api/incidents/{iid}/brief", headers=h).json()
    assert brief["source"] == "rules"  # Ollama is pointed at a closed port in tests
    assert client.get(f"/api/incidents/{iid}", headers=h).json()["brief"]["summary"] == brief["summary"]

    ov = client.get("/api/overview", headers=h).json()
    assert ov["analyses"] >= 1 and ov["triage_precision"] == 1.0

    inbox = client.get("/api/incidents?status=acknowledged", headers=h).json()
    assert [r["id"] for r in inbox] == [iid] and inbox[0]["analysis_name"] == a["name"]
    everything = client.get("/api/incidents", headers=h).json()
    assert len(everything) == len(a["incidents"]) and "brief" not in everything[0]
    order = ["high", "medium", "low"]
    assert [r["severity"] for r in everything] == sorted((r["severity"] for r in everything), key=order.index)
    assert len(client.get("/api/incidents?limit=2", headers=h).json()) == 2
    assert client.get("/api/incidents?status=bogus", headers=h).status_code == 422

    # another user cannot see or touch it
    other = auth(client, "eve@example.com", "Eve")
    assert client.get(f"/api/analyses/{aid}", headers=other).status_code == 404
    assert client.get(f"/api/incidents/{iid}", headers=other).status_code == 404
    assert client.get("/api/incidents", headers=other).json() == []
    assert client.patch(f"/api/incidents/{iid}", json={"status": "resolved"}, headers=other).status_code == 404
    assert client.delete(f"/api/analyses/{aid}", headers=other).status_code == 404

    assert client.delete(f"/api/analyses/{aid}", headers=h).status_code == 204
    assert client.get(f"/api/analyses/{aid}", headers=h).status_code == 404
    assert client.get(f"/api/incidents/{iid}", headers=h).status_code == 404


def test_upload_validation(client):
    h = auth(client)
    assert client.post("/api/analyses", headers=h).status_code == 422
    assert client.post("/api/analyses", files={"file": ("e.log", b"  \n")}, headers=h).status_code == 422
    assert client.post("/api/analyses", files={"file": ("b.bin", b"\x00\x01\x02" * 100)}, headers=h).status_code == 415
    big = b"x" * (5 * 1024 * 1024 + 10)
    assert client.post("/api/analyses", files={"file": ("big.log", big)}, headers=h).status_code == 413
    ok = client.post("/api/analyses", files={"file": ("app.log", b"2024-01-01 10:00:00 ERROR something odd\n")}, headers=h)
    assert ok.status_code == 202
    a = client.get(f"/api/analyses/{ok.json()['id']}", headers=h).json()
    assert a["status"] == "done" and a["summary"]["unseen_lines"] == 1


def test_sync_mode_returns_finished_analysis(client, monkeypatch):
    """Serverless mode: the POST itself returns the finished analysis."""
    import app.main as main

    monkeypatch.setattr(main, "SYNC_ANALYSIS", True)
    h = auth(client, "sync@example.com", "Sync")
    r = client.post("/api/analyses", data={"use_sample": "true"}, headers=h)
    assert r.status_code == 202 and r.json()["status"] == "done" and r.json()["summary"]["incidents"] > 0


@pytest.mark.parametrize(
    "payload, field, needle",
    [
        ({"email": "not-an-email", "name": "A", "password": "abc12345"}, "email", "@"),
        ({"email": "a@b", "name": "A", "password": "abc12345"}, "email", "period"),
        ({"email": "ok@example.org", "name": "   ", "password": "abc12345"}, "name", "Enter your name"),
        ({"email": "ok@example.org", "name": "A", "password": "short1"}, "password", "8 characters"),
        ({"email": "ok@example.org", "name": "A", "password": "lettersonly"}, "password", "letter and one number"),
        ({"email": "jordan@example.org", "name": "A", "password": "jordan2024!"}, None, "must not contain your email"),
    ],
)
def test_signup_validation_messages(client, payload, field, needle):
    r = client.post("/api/auth/signup", json=payload)
    assert r.status_code == 422
    errs = r.json()["detail"]
    hit = [e for e in errs if needle in e["msg"]]
    assert hit, errs
    if field:
        assert hit[0]["loc"][-1] == field


def test_email_normalised_and_case_insensitive(client):
    r = client.post(
        "/api/auth/signup", json={"email": "  Mixed.Case@Example.ORG ", "name": "  Mixed   Case ", "password": "abc12345"}
    )
    assert (
        r.status_code == 201
        and r.json()["user"]["email"] == "mixed.case@example.org"
        and r.json()["user"]["name"] == "Mixed Case"
    )
    assert client.post("/api/auth/login", json={"email": "MIXED.case@example.org", "password": "abc12345"}).status_code == 200


def test_validate_email_endpoint_syntax(client):
    assert client.post("/api/auth/validate-email", json={"email": "x@@y"}).json()["valid"] is False
    assert client.post("/api/auth/validate-email", json={"email": "Ok@Example.org"}).json() == {
        "valid": True,
        "email": "ok@example.org",
        "message": None,
    }


def test_email_deliverability_dns():
    """Needs network: real DNS lookups. Skipped offline."""
    import socket

    from app.main import normalize_email

    try:
        socket.gethostbyname("gmail.com")
    except OSError:
        pytest.skip("no network")
    assert normalize_email("someone@gmail.com", deliverability=True) == "someone@gmail.com"
    for bad in ("someone@example.com", "someone@no-such-domain-tw9q3.com"):
        with pytest.raises(ValueError):
            normalize_email(bad, deliverability=True)


def test_validation_errors_never_echo_password(client):
    r = client.post("/api/auth/signup", json={"email": "z@example.org", "name": "Z", "password": "secretonly"})
    assert r.status_code == 422 and "secretonly" not in r.text and "input" not in r.text


def test_login_burst_cannot_exceed_limit(client):
    """Concurrent wrong-password burst: at most 5 attempts get a real check (the rest 429)."""
    from concurrent.futures import ThreadPoolExecutor

    auth(client, "burst@example.com", "Burst")
    body = {"email": "burst@example.com", "password": "wrong-pass-1"}
    with ThreadPoolExecutor(10) as pool:
        codes = list(pool.map(lambda _: client.post("/api/auth/login", json=body).status_code, range(20)))
    assert codes.count(401) <= 5 and codes.count(429) >= 15, codes


def test_unknown_email_login_takes_scrypt_time(client):
    import time

    auth(client, "timing@example.com", "Timing")

    def t(email):
        s = time.perf_counter()
        client.post("/api/auth/login", json={"email": email, "password": "wrong-pass-2"})
        return time.perf_counter() - s

    known, unknown = min(t("timing@example.com") for _ in range(3)), min(t(f"ghost{i}@example.com") for i in range(3))
    assert unknown > known * 0.5, (known, unknown)


def test_upload_requires_content_length_and_security_headers(client):
    h = auth(client)
    r = client.get("/api/analyses", headers=h)
    assert r.headers["x-content-type-options"] == "nosniff" and r.headers["x-frame-options"] == "DENY"
    huge = client.post(
        "/api/analyses",
        headers={**h, "content-length": str(10**10), "content-type": "multipart/form-data; boundary=x"},
        content=b"",
    )
    assert huge.status_code == 413


def test_stale_running_analysis_is_expired(client):
    from datetime import timedelta

    from app.db import Analysis, SessionLocal, User, now

    h = auth(client)
    with SessionLocal() as db:
        uid = db.query(User).filter_by(email="ana@example.com").one().id
        a = Analysis(owner_id=uid, name="stuck", status="running", created_at=now() - timedelta(minutes=30))
        db.add(a)
        db.commit()
        aid = a.id
    r = client.get(f"/api/analyses/{aid}", headers=h).json()
    assert r["status"] == "failed" and "Timed out" in r["error"]


def test_failed_analysis_hides_internals(client, monkeypatch):
    import app.main as main

    def boom(*a, **k):
        raise RuntimeError("/secret/path/details")

    monkeypatch.setattr(main.Engine, "analyze", boom)
    h = auth(client)
    aid = client.post("/api/analyses", data={"use_sample": "true"}, headers=h).json()["id"]
    a = client.get(f"/api/analyses/{aid}", headers=h).json()
    assert a["status"] == "failed" and "/secret" not in a["error"] and "reference" in a["error"]


def _demo(client):
    r = client.post("/api/auth/demo")
    assert r.status_code == 201, r.text
    d = r.json()
    return d, {"Authorization": f"Bearer {d['token']}"}


def test_demo_opens_a_ready_workspace(client):
    d, h = _demo(client)
    assert d["user"]["demo"] is True and d["user"]["email"].endswith("@demo.tracewise.invalid")
    me = client.get("/api/auth/me", headers=h).json()
    assert me["demo"] is True and me["id"] == d["user"]["id"]
    a = client.get(f"/api/analyses/{d['analysis_id']}", headers=h).json()
    assert a["status"] == "done" and a["summary"]["sessions"] == 1340 and a["incidents"] and a["timeline"]
    inbox = client.get("/api/incidents?status=open", headers=h).json()
    assert inbox and all(i["analysis_id"] == d["analysis_id"] for i in inbox)
    # the full product works: triage, brief, own uploads
    iid = inbox[0]["id"]
    assert client.patch(f"/api/incidents/{iid}", json={"verdict": "true_positive"}, headers=h).status_code == 200
    assert client.post(f"/api/incidents/{iid}/brief", headers=h).status_code == 200
    up = client.post("/api/analyses", files={"file": ("mine.log", b"2024-01-01 10:00:00 ERROR odd thing\n")}, headers=h)
    assert up.status_code == 202
    assert client.get("/api/auth/me").status_code == 401  # and real accounts are unaffected
    assert auth(client, "real@example.com", "Real")["Authorization"]


def test_demo_workspaces_are_isolated(client):
    a, ha = _demo(client)
    b, hb = _demo(client)
    assert a["user"]["id"] != b["user"]["id"]
    assert client.get(f"/api/analyses/{a['analysis_id']}", headers=hb).status_code == 404
    assert all(i["analysis_id"] == b["analysis_id"] for i in client.get("/api/incidents", headers=hb).json())


def test_demo_account_cannot_log_in_with_a_password(client):
    d, _ = _demo(client)
    for pw in ("!demo-no-password", "", "anything123"):
        r = client.post("/api/auth/login", json={"email": d["user"]["email"], "password": pw or "x"})
        assert r.status_code in (401, 422)


def test_demo_creation_is_rate_limited(client):
    codes = [client.post("/api/auth/demo").status_code for _ in range(10)]
    assert codes[:8] == [201] * 8 and codes[8:] == [429, 429]


def test_expired_demo_workspaces_are_deleted(client):
    from datetime import timedelta

    from app.db import Analysis, Incident, SessionLocal, User, now
    from sqlalchemy import select

    old, _ = _demo(client)
    fresh, _ = _demo(client)  # newer ids exist, so SQLite can't hand the old ids to the next visitor
    with SessionLocal() as db:
        u = db.get(User, old["user"]["id"])
        u.created_at = now() - timedelta(hours=25)
        db.commit()
    _demo(client)  # any new demo purges expired ones
    with SessionLocal() as db:
        assert db.get(User, old["user"]["id"]) is None
        assert db.get(Analysis, old["analysis_id"]) is None
        assert db.scalar(select(Incident).where(Incident.analysis_id == old["analysis_id"])) is None
        assert db.get(User, fresh["user"]["id"]) is not None  # live demos are kept
        assert db.get(Analysis, fresh["analysis_id"]) is not None


def test_precomputed_demo_sample_matches_the_model():
    import io
    import json

    from app.main import SAMPLE_LOG, SAMPLE_RESULT, engine, slim_sample

    fresh = slim_sample(engine().analyze(io.StringIO(SAMPLE_LOG.read_text())))
    stored = json.loads(SAMPLE_RESULT.read_text())
    timing = lambda d: {k: v for k, v in d.items() if k != "processing_ms"}  # noqa: E731 - wall-clock, varies run to run
    assert timing(stored["summary"]) == timing(json.loads(json.dumps(fresh["summary"])))  # else rerun build_demo_sample.py
    assert [i["fingerprint"] for i in stored["incidents"]] == [i["fingerprint"] for i in fresh["incidents"]]
    keys = {k for i in stored["incidents"] for k in i["session_keys"][:25]}
    assert {s["key"] for s in stored["sessions"]} == keys


def test_demo_site_wide_cap(client, monkeypatch):
    import app.main as main

    monkeypatch.setattr(main, "DEMO_CAP_PER_HOUR", 2)
    codes = [client.post("/api/auth/demo").status_code for _ in range(3)]
    assert codes == [201, 201, 429]


def test_demo_ipv6_visitors_share_a_limit_per_64():
    from app.main import demo_throttle_key

    assert demo_throttle_key("2001:db8:1:2:aaaa::1") == demo_throttle_key("2001:db8:1:2:bbbb::9") == "2001:db8:1:2::/64"
    assert demo_throttle_key("203.0.113.7") == "203.0.113.7" and demo_throttle_key("unknown") == "unknown"


def test_demo_uploads_are_throttled(client):
    _, h = _demo(client)
    codes = [
        client.post("/api/analyses", files={"file": ("a.log", b"2024-01-01 10:00:00 INFO x\n")}, headers=h).status_code
        for _ in range(11)
    ]
    assert codes[:10] == [202] * 10 and codes[10] == 429
