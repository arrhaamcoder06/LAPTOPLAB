"""API route modules."""

from .diagnostics import router as diagnostics_router
from .health import router as health_router
from .history import router as history_router
from .laptops import router as laptops_router
from .reports import router as reports_router

__all__ = [
    "diagnostics_router",
    "health_router",
    "history_router",
    "laptops_router",
    "reports_router",
]
