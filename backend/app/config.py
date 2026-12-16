"""Application configuration loaded from environment variables."""

import os
from typing import List

try:
    from dotenv import load_dotenv

    load_dotenv()
except ImportError:  # pragma: no cover - optional in minimal environments
    pass

DEFAULT_DEV_ORIGINS = [
    "http://127.0.0.1:5500",
    "http://localhost:5500",
    "http://127.0.0.1:3000",
    "http://localhost:3000",
    "http://127.0.0.1:8000",
    "http://localhost:8000",
]

DEFAULT_PROD_ORIGINS = [
    "https://laptoplab.arrhaamjain.workers.dev",
]


def get_app_env() -> str:
    """Return the normalized application environment name."""
    return os.getenv("APP_ENV", "development").strip().lower() or "development"


def get_database_url() -> str:
    """Return configured database URL, normalizing postgres:// if supplied."""
    raw = os.getenv("DATABASE_URL", "sqlite:///./laptoplab.db").strip()
    if raw.startswith("postgres://"):
        return "postgresql://" + raw[len("postgres://") :]
    return raw


def get_cors_origins() -> List[str]:
    """Return allowed CORS origins from CORS_ORIGINS env var or safe environment defaults."""
    raw = os.getenv("CORS_ORIGINS", "").strip()
    if not raw:
        return list(DEFAULT_DEV_ORIGINS) if get_app_env() != "production" else list(DEFAULT_PROD_ORIGINS)
    if raw == "*":
        return ["*"]
    return [
        "file://" if origin.strip() == "file://" else origin.strip().rstrip("/")
        for origin in raw.split(",")
        if origin.strip()
    ]


def should_seed_sample_laptops() -> bool:
    """Return True when empty laptops table should be seeded with demo entries."""
    return os.getenv("SEED_SAMPLE_LAPTOPS", "true").strip().lower() in {"1", "true", "yes", "on"}
