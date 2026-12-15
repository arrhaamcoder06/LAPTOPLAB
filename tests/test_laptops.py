"""Tests for SQLite Laptop database model, seeding, CRUD, and filtering endpoints."""

import os
import sys
import tempfile
from pathlib import Path

from sqlalchemy import create_engine, inspect, text

BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

TEST_DB_PATH = Path(tempfile.gettempdir()) / "project_laptoplab_test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DB_PATH.as_posix()}"

from fastapi.testclient import TestClient  # noqa: E402

from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402


def test_list_laptops_seeds_sample_records() -> None:
    """Verify startup seeds clearly marked sample laptops into SQLite."""
    with TestClient(app) as client:
        response = client.get("/api/laptops")
    assert response.status_code == 200
    items = response.json()
    assert len(items) >= 6
    assert any(item["is_sample"] is True for item in items)
    first = items[0]
    for field in ("id", "brand", "model", "cpu", "gpu", "ram_gb", "storage_gb", "display", "refresh_rate_hz"):
        assert field in first


def test_search_and_filter_laptops() -> None:
    """Verify query filtering by brand, cpu, gpu, search, and price bounds."""
    with TestClient(app) as client:
        brand_res = client.get("/api/laptops", params={"brand": "ASUS"})
        cpu_res = client.get("/api/laptops", params={"cpu": "Ryzen"})
        gpu_res = client.get("/api/laptops", params={"gpu": "RTX 4070"})
        price_res = client.get("/api/laptops", params={"max_price": 1300})
        search_res = client.get("/api/laptops", params={"search": "MacBook"})

    assert brand_res.status_code == 200
    assert all("ASUS" in item["brand"] for item in brand_res.json())

    assert cpu_res.status_code == 200
    assert all("Ryzen" in item["cpu"] for item in cpu_res.json())

    assert gpu_res.status_code == 200
    assert all("RTX 4070" in item["gpu"] for item in gpu_res.json())

    assert price_res.status_code == 200
    assert len(price_res.json()) >= 1
    assert all(item["approx_price_usd"] <= 1300 for item in price_res.json())

    assert search_res.status_code == 200
    assert any("MacBook" in item["model"] for item in search_res.json())


def test_create_get_and_delete_laptop_sqlite_persistence() -> None:
    """Verify POST, GET /{id}, and DELETE /{id} persist and remove rows in SQLite."""
    payload = {
        "brand": "Framework",
        "model": "Laptop 16 Custom",
        "cpu": "AMD Ryzen 7 7840HS",
        "gpu": "Radeon RX 7700S",
        "ram_gb": 32,
        "storage_gb": 1024,
        "storage_type": "NVMe SSD",
        "display": "16.0\" 2560x1600 IPS",
        "refresh_rate_hz": 165,
        "battery_wh": 85.0,
        "approx_price_usd": 1699,
        "notes": "Test record created by pytest",
    }

    with TestClient(app) as client:
        create_res = client.post("/api/laptops", json=payload)
        assert create_res.status_code == 201
        created = create_res.json()
        laptop_id = created["id"]
        assert created["brand"] == "Framework"
        assert created["model"] == "Laptop 16 Custom"
        assert created["is_sample"] is False

        get_res = client.get(f"/api/laptops/{laptop_id}")
        assert get_res.status_code == 200
        assert get_res.json()["cpu"] == "AMD Ryzen 7 7840HS"

        del_res = client.delete(f"/api/laptops/{laptop_id}")
        assert del_res.status_code == 200
        assert del_res.json() == {"deleted": True, "id": laptop_id}

        after_del = client.get(f"/api/laptops/{laptop_id}")
        assert after_del.status_code == 404


def test_laptop_validation_and_not_found_errors() -> None:
    """Verify 404 for missing laptop IDs and 422 for invalid creation payloads."""
    with TestClient(app) as client:
        missing_get = client.get("/api/laptops/999999")
        missing_del = client.delete("/api/laptops/999999")
        bad_post = client.post(
            "/api/laptops",
            json={
                "brand": "Test",
                "model": "Bad",
                "cpu": "Test CPU",
                "gpu": "Test GPU",
                "ram_gb": 0,
                "storage_gb": 8,
                "display": "14\"",
            },
        )

    assert missing_get.status_code == 404
    assert missing_del.status_code == 404
    assert bad_post.status_code == 422


def test_init_db_upgrades_legacy_empty_laptops_table(monkeypatch) -> None:
    """Verify init_db cleanly upgrades an empty Milestone 1 laptops schema."""
    legacy_db = Path(tempfile.gettempdir()) / "project_laptoplab_legacy_upgrade.db"
    if legacy_db.exists():
        legacy_db.unlink()

    temp_engine = create_engine(f"sqlite:///{legacy_db.as_posix()}", connect_args={"check_same_thread": False})
    with temp_engine.begin() as conn:
        conn.execute(
            text(
                "CREATE TABLE laptops (id INTEGER PRIMARY KEY, name VARCHAR(120), brand VARCHAR(80), created_at DATETIME)"
            )
        )

    import app.database as db_module

    monkeypatch.setattr(db_module, "engine", temp_engine)
    init_db()

    cols = {col["name"] for col in inspect(temp_engine).get_columns("laptops")}
    assert {"model", "cpu", "gpu", "ram_gb", "storage_gb", "is_sample"}.issubset(cols)
    temp_engine.dispose()
    if legacy_db.exists():
        legacy_db.unlink()
