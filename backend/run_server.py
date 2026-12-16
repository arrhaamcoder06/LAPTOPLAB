"""Standalone desktop/local entrypoint for the LaptopLab FastAPI backend."""

from __future__ import annotations

import argparse
import multiprocessing
import os
import sys
from pathlib import Path


def _ensure_backend_on_path() -> None:
    """Ensure the backend package root is importable in both dev and frozen runs."""
    if getattr(sys, "frozen", False):
        bundle_dir = Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent))
    else:
        bundle_dir = Path(__file__).resolve().parent

    bundle_str = str(bundle_dir)
    if bundle_str not in sys.path:
        sys.path.insert(0, bundle_str)


def main() -> None:
    """Parse local server options and launch Uvicorn on 127.0.0.1."""
    multiprocessing.freeze_support()
    _ensure_backend_on_path()

    parser = argparse.ArgumentParser(description="Run the LaptopLab local FastAPI backend.")
    parser.add_argument(
        "--host",
        default=os.getenv("LAPTOPLAB_HOST", "127.0.0.1"),
        help="Bind host (defaults to 127.0.0.1).",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=int(os.getenv("PORT", "8000")),
        help="Bind port (defaults to PORT env var or 8000).",
    )
    parser.add_argument(
        "--log-level",
        default=os.getenv("LAPTOPLAB_LOG_LEVEL", "info"),
        help="Uvicorn log level.",
    )
    args = parser.parse_args()

    # Keep local desktop binding restricted to loopback unless explicitly overridden.
    host = (args.host or "127.0.0.1").strip()
    if host == "0.0.0.0":
        host = "127.0.0.1"

    import uvicorn
    from app.main import app

    uvicorn.run(
        app,
        host=host,
        port=args.port,
        log_level=args.log_level,
        access_log=False,
    )


if __name__ == "__main__":
    main()
