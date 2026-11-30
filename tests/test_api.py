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

    # another user cannot see or touch it
    other = auth(client, "eve@example.com", "Eve")
    assert client.get(f"/api/analyses/{aid}", headers=other).status_code == 404
    assert client.get(f"/api/incidents/{iid}", headers=other).status_code == 404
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
