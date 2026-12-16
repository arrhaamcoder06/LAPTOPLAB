"""Security tests for local desktop token auth, public destructive guards, and Render proxy rate limiting."""

import os
import sys
import tempfile
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

TEST_DB_PATH = Path(tempfile.gettempdir()) / "project_laptoplab_test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DB_PATH.as_posix()}"

from app.config import get_cors_origins  # noqa: E402
from app.main import app  # noqa: E402
from app.security import rate_limiter  # noqa: E402


def test_local_desktop_token_blocks_unauthorized_and_allows_valid_requests(monkeypatch) -> None:
    """Verify per-launch local token rejects unauthenticated requests while allowing valid desktop calls."""
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("LAPTOPLAB_DESKTOP", "1")
    monkeypatch.setenv("LAPTOPLAB_LOCAL_TOKEN", "test-ephemeral-secret-token")
    rate_limiter.reset()

    with TestClient(app) as client:
        # Liveness remains accessible
        health_res = client.get("/health")
        assert health_res.status_code == 200

        # Browser tab / curl without token is rejected with 401
        unauth_diag = client.get("/api/diagnostics/memory")
        unauth_laptops = client.get("/api/laptops")
        unauth_delete = client.delete("/api/history")
        assert unauth_diag.status_code == 401
        assert unauth_laptops.status_code == 401
        assert unauth_delete.status_code == 401

        # Wrong token is rejected with 401
        wrong_res = client.get("/api/laptops", headers={"X-LaptopLab-Token": "wrong-token"})
        assert wrong_res.status_code == 401

        # Valid Electron desktop token succeeds for reads, writes, and deletes
        headers = {"X-LaptopLab-Token": "test-ephemeral-secret-token"}
        ok_laptops = client.get("/api/laptops", headers=headers)
        assert ok_laptops.status_code == 200
        assert len(ok_laptops.json()) >= 1

        created = client.post(
            "/api/history",
            headers=headers,
            json={
                "test_name": "Desktop Auth Check",
                "category": "diagnostic",
                "result_summary": "OK",
                "status": "Healthy",
            },
        )
        assert created.status_code == 201
        created_id = created.json()["id"]

        deleted = client.delete(f"/api/history/{created_id}", headers=headers)
        assert deleted.status_code == 200
        assert deleted.json() == {"deleted": True, "id": created_id}


def test_public_hosted_blocks_destructive_deletes_and_preserves_legitimate_reads(monkeypatch) -> None:
    """Verify public Render production mode blocks DELETE mutations (403) while keeping read/PDF/diagnostics working."""
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.delenv("LAPTOPLAB_DESKTOP", raising=False)
    monkeypatch.delenv("LAPTOPLAB_LOCAL_TOKEN", raising=False)
    monkeypatch.delenv("LAPTOPLAB_PUBLIC_ALLOW_DESTRUCTIVE", raising=False)
    rate_limiter.reset()

    with TestClient(app) as client:
        # Destructive deletes rejected with clear 403 error
        del_hist_all = client.delete("/api/history")
        del_hist_one = client.delete("/api/history/1")
        del_laptop = client.delete("/api/laptops/1")
        assert del_hist_all.status_code == 403
        assert del_hist_one.status_code == 403
        assert del_laptop.status_code == 403
        assert "public hosted API" in del_hist_all.json()["detail"]

        # Legitimate public read/diagnostics/report endpoints still work
        assert client.get("/").status_code == 200
        assert client.get("/health").status_code == 200
        assert client.get("/api/laptops").status_code == 200
        assert client.get("/api/laptops/1").status_code == 200
        assert client.get("/api/history").status_code == 200
        assert client.get("/api/diagnostics/memory").status_code == 200

        pdf_res = client.post("/api/reports/pdf", json={"save_snapshot": False})
        assert pdf_res.status_code == 200
        assert pdf_res.content.startswith(b"%PDF-")


def test_public_rate_limiter_respects_render_forwarded_ip_and_returns_429(monkeypatch) -> None:
    """Verify per-IP rate limiting behind Render X-Forwarded-For returns 429 with Retry-After."""
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.delenv("LAPTOPLAB_DESKTOP", raising=False)
    monkeypatch.delenv("LAPTOPLAB_LOCAL_TOKEN", raising=False)
    monkeypatch.setenv("LAPTOPLAB_RATE_LIMIT_ENABLED", "true")
    monkeypatch.setenv("LAPTOPLAB_RATE_LIMIT_READS", "3")
    monkeypatch.setenv("LAPTOPLAB_RATE_LIMIT_WRITES", "2")
    rate_limiter.reset()

    with TestClient(app) as client:
        ip_a = {"X-Forwarded-For": "203.0.113.10, 10.0.0.1"}
        for expected_rem in ("2", "1", "0"):
            res = client.get("/api/laptops", headers=ip_a)
            assert res.status_code == 200
            assert res.headers.get("X-RateLimit-Remaining") == expected_rem

        blocked = client.get("/api/laptops", headers=ip_a)
        assert blocked.status_code == 429
        assert "Retry-After" in blocked.headers
        assert blocked.json()["retry_after_seconds"] >= 1

        # Second client IP behind Render proxy has its own independent quota
        ip_b = {"X-Forwarded-For": "198.51.100.42"}
        other_client_ok = client.get("/api/laptops", headers=ip_b)
        assert other_client_ok.status_code == 200

        # Write rate limit enforces stricter threshold independently
        w1 = client.post(
            "/api/history",
            headers=ip_b,
            json={"test_name": "Bench 1", "category": "benchmark", "result_summary": "100", "status": "Completed"},
        )
        w2 = client.post(
            "/api/history",
            headers=ip_b,
            json={"test_name": "Bench 2", "category": "benchmark", "result_summary": "200", "status": "Completed"},
        )
        w3 = client.post(
            "/api/history",
            headers=ip_b,
            json={"test_name": "Bench 3", "category": "benchmark", "result_summary": "300", "status": "Completed"},
        )
        assert w1.status_code == 201
        assert w2.status_code == 201
        assert w3.status_code == 429

    rate_limiter.reset()


def test_cors_allows_electron_null_origin_and_blocks_evil_origin(monkeypatch) -> None:
    """Verify Electron local CORS allows null origin without exposing * to untrusted web tabs."""
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("CORS_ORIGINS", "null,file://")
    origins = get_cors_origins()
    assert origins == ["null", "file://"]

    with TestClient(app) as client:
        evil_preflight = client.options(
            "/api/laptops",
            headers={
                "Origin": "https://evil.example",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert evil_preflight.headers.get("access-control-allow-origin") != "https://evil.example"
        assert evil_preflight.headers.get("access-control-allow-origin") != "*"

    temp_app = FastAPI()
    temp_app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Accept", "X-LaptopLab-Token"],
    )

    @temp_app.get("/ping")
    def _ping():
        return {"ok": True}

    with TestClient(temp_app) as c2:
        null_res = c2.get("/ping", headers={"Origin": "null"})
        evil_res = c2.get("/ping", headers={"Origin": "https://evil.example"})
        assert null_res.headers.get("access-control-allow-origin") == "null"
        assert evil_res.headers.get("access-control-allow-origin") is None
