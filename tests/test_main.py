"""Basic smoke and configuration tests for the FastAPI backend."""

import os
import sys
import tempfile
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

TEST_DB_PATH = Path(tempfile.gettempdir()) / "project_laptoplab_test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DB_PATH.as_posix()}"

from fastapi.testclient import TestClient  # noqa: E402

from app.config import get_cors_origins, get_database_url  # noqa: E402
from app.main import app  # noqa: E402


def test_read_root() -> None:
    """Verify the root endpoint returns the welcome metadata and docs link."""
    with TestClient(app) as client:
        response = client.get("/")
    assert response.status_code == 200
    data = response.json()
    assert data["message"] == "Welcome to PROJECT_LAPTOPLAB API"
    assert data["docs_url"] == "/docs"


def test_health_check() -> None:
    """Verify the health endpoint confirms SQLite connectivity."""
    with TestClient(app) as client:
        response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "database": "connected"}


def test_production_config_cors_and_database_normalization(monkeypatch) -> None:
    """Verify production CORS defaults to empty unless configured and postgres:// normalizes."""
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.delenv("CORS_ORIGINS", raising=False)
    assert get_cors_origins() == []

    monkeypatch.setenv("CORS_ORIGINS", "https://laptoplab-web.onrender.com/, https://example.com")
    assert get_cors_origins() == ["https://laptoplab-web.onrender.com", "https://example.com"]

    monkeypatch.setenv("DATABASE_URL", "postgres://user:pass@host:5432/db")
    assert get_database_url() == "postgresql://user:pass@host:5432/db"
