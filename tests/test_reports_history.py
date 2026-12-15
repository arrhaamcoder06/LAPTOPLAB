"""Tests for PDF Health Report generation and SQLite Test History endpoints."""

import os
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

TEST_DB_PATH = Path(tempfile.gettempdir()) / "project_laptoplab_test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DB_PATH.as_posix()}"

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402
from app.services import system_info_service  # noqa: E402


def test_history_crud_filter_and_clear() -> None:
    """Verify POST, GET, GET/{id}, category filter, DELETE/{id}, and DELETE clear."""
    with TestClient(app) as client:
        # Clean starting state
        clear_init = client.delete("/api/history")
        assert clear_init.status_code == 200

        cpu_payload = {
            "test_name": "Browser CPU Benchmark",
            "category": "benchmark",
            "result_summary": "320,000 ops/s @ 60 FPS",
            "status": "Completed",
            "details": {"opsPerSec": 320000, "fps": 60, "durationSec": 2.0},
        }
        diag_payload = {
            "test_name": "Full Diagnostic Sweep",
            "category": "diagnostic",
            "result_summary": "Windows 10 | CPU 45% | RAM 70% | Net OK",
            "status": "Healthy",
            "details": {"os": "Windows 10"},
        }

        r1 = client.post("/api/history", json=cpu_payload)
        r2 = client.post("/api/history", json=diag_payload)
        assert r1.status_code == 201
        assert r2.status_code == 201
        id1 = r1.json()["id"]
        id2 = r2.json()["id"]

        all_res = client.get("/api/history")
        assert all_res.status_code == 200
        assert len(all_res.json()) == 2

        bench_only = client.get("/api/history", params={"category": "benchmark"})
        assert bench_only.status_code == 200
        assert len(bench_only.json()) == 1
        assert bench_only.json()[0]["id"] == id1

        single_res = client.get(f"/api/history/{id2}")
        assert single_res.status_code == 200
        assert single_res.json()["details"]["os"] == "Windows 10"

        del_res = client.delete(f"/api/history/{id1}")
        assert del_res.status_code == 200
        assert del_res.json() == {"deleted": True, "id": id1}

        missing = client.get(f"/api/history/{id1}")
        assert missing.status_code == 404

        clear_after = client.delete("/api/history")
        assert clear_after.status_code == 200
        assert clear_after.json()["deleted_count"] >= 1


def test_history_validation_and_not_found() -> None:
    """Verify 404 on missing history ID and 422 on invalid POST payload."""
    with TestClient(app) as client:
        assert client.get("/api/history/999999").status_code == 404
        assert client.delete("/api/history/999999").status_code == 404
        bad_post = client.post(
            "/api/history",
            json={"test_name": "", "category": "benchmark", "result_summary": "x"},
        )
        assert bad_post.status_code == 422


def test_history_persists_across_server_restart(monkeypatch) -> None:
    """Verify history entries survive SQLite engine disposal and app restart."""
    persist_db = Path(tempfile.gettempdir()) / "project_laptoplab_history_restart.db"
    if persist_db.exists():
        persist_db.unlink()

    import app.database as db_module
    import app.main as main_module

    engine1 = create_engine(f"sqlite:///{persist_db.as_posix()}", connect_args={"check_same_thread": False})
    session1 = sessionmaker(autocommit=False, autoflush=False, bind=engine1)
    monkeypatch.setattr(db_module, "engine", engine1)
    monkeypatch.setattr(db_module, "SessionLocal", session1)
    monkeypatch.setattr(main_module, "SessionLocal", session1)

    with TestClient(app) as client1:
        res = client1.post(
            "/api/history",
            json={
                "test_name": "Persistence Check",
                "category": "snapshot",
                "result_summary": "Saved before simulated restart",
                "status": "Healthy",
            },
        )
        assert res.status_code == 201
        saved_id = res.json()["id"]
    engine1.dispose()

    # Simulate fresh process/engine reconnecting to same SQLite file
    engine2 = create_engine(f"sqlite:///{persist_db.as_posix()}", connect_args={"check_same_thread": False})
    session2 = sessionmaker(autocommit=False, autoflush=False, bind=engine2)
    monkeypatch.setattr(db_module, "engine", engine2)
    monkeypatch.setattr(db_module, "SessionLocal", session2)
    monkeypatch.setattr(main_module, "SessionLocal", session2)

    with TestClient(app) as client2:
        fetched = client2.get(f"/api/history/{saved_id}")
        assert fetched.status_code == 200
        assert fetched.json()["test_name"] == "Persistence Check"
    engine2.dispose()

    if persist_db.exists():
        persist_db.unlink()


def test_pdf_health_report_post_and_get() -> None:
    """Verify POST and GET /api/reports/pdf return valid downloadable PDFs and record a snapshot."""
    payload = {
        "title": "LAPTOPLAB System Health Report",
        "display": {
            "screenResolution": "1920x1080",
            "viewportSize": "1280x800",
            "pixelRatio": 1.25,
            "colorDepth": 24,
            "colorGamut": "sRGB",
            "hdrSupported": False,
            "estimatedRefreshHz": 60,
        },
        "benchmarks": {
            "cpu": {"opsPerSec": 410000, "fps": 60, "durationSec": 2.0, "status": "Completed"},
            "ram": {"throughputMbPerSec": 2450, "bufferMb": 16, "durationSec": 2.0, "status": "Completed"},
        },
        "save_snapshot": True,
    }

    with TestClient(app) as client:
        client.delete("/api/history")

        post_res = client.post("/api/reports/pdf", json=payload)
        assert post_res.status_code == 200
        assert post_res.headers["content-type"] == "application/pdf"
        assert "attachment; filename=" in post_res.headers["content-disposition"]
        assert post_res.content.startswith(b"%PDF-")
        assert len(post_res.content) > 1000

        get_res = client.get("/api/reports/pdf", params={"save_snapshot": False})
        assert get_res.status_code == 200
        assert get_res.headers["content-type"] == "application/pdf"
        assert get_res.content.startswith(b"%PDF-")

        # Verify POST recorded exactly one snapshot in SQLite history
        hist = client.get("/api/history", params={"category": "snapshot"})
        assert hist.status_code == 200
        assert len(hist.json()) == 1
        assert hist.json()[0]["test_name"] == "PDF Health Report"


def test_pdf_report_handles_unavailable_hardware_gracefully() -> None:
    """Verify PDF generation succeeds cleanly even when battery and GPU are unavailable."""
    with patch.object(system_info_service.psutil, "sensors_battery", return_value=None), patch.object(
        system_info_service, "_read_nvidia_smi_gpus", return_value=[]
    ), patch.object(system_info_service, "_read_windows_gpus", return_value=[]):
        with TestClient(app) as client:
            res = client.post("/api/reports/pdf", json={"save_snapshot": False})

    assert res.status_code == 200
    assert res.content.startswith(b"%PDF-")
