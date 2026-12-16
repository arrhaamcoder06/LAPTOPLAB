"""FastAPI application entry point for PROJECT_LAPTOPLAB."""

from contextlib import asynccontextmanager
import logging
from typing import AsyncIterator

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .config import get_app_env, get_cors_origins, should_seed_sample_laptops
from .database import SessionLocal, init_db
from .routers import diagnostics_router, health_router, history_router, laptops_router, reports_router
from .security import security_dispatch
from .services.laptop_service import seed_sample_laptops

logger = logging.getLogger("laptoplab")


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Initialize database tables and optionally seed sample laptops on startup."""
    init_db()
    if should_seed_sample_laptops():
        db = SessionLocal()
        try:
            seed_sample_laptops(db)
        finally:
            db.close()
    yield


app = FastAPI(
    title="PROJECT_LAPTOPLAB API",
    description="Hardware diagnostics, browser benchmark history, laptop catalog, and PDF health reports.",
    version="1.0.0",
    lifespan=lifespan,
)

app.middleware("http")(security_dispatch)

cors_origins = get_cors_origins()
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Accept", "X-LaptopLab-Token"],
    expose_headers=["Content-Disposition", "Retry-After", "X-RateLimit-Limit", "X-RateLimit-Remaining"],
)


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, exc: Exception) -> JSONResponse:
    """Return a clean JSON 500 response without leaking internal stack traces."""
    logger.exception("Unhandled server error: %s", exc)
    return JSONResponse(status_code=500, content={"detail": "Internal server error"})


app.include_router(health_router)
app.include_router(diagnostics_router)
app.include_router(laptops_router)
app.include_router(history_router)
app.include_router(reports_router)


@app.get("/")
def read_root() -> dict:
    """Return basic API metadata."""
    return {
        "name": "PROJECT_LAPTOPLAB API",
        "version": "1.0.0",
        "environment": get_app_env(),
        "docs_url": "/docs",
        "message": "Welcome to PROJECT_LAPTOPLAB API",
    }
