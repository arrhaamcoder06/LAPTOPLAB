"""Request security helpers: local Electron token auth, public API rate limiting, and mutation guards."""

from collections import deque
import hmac
import ipaddress
import os
import threading
import time
from typing import Deque, Dict, Optional, Tuple

from fastapi import Request
from fastapi.responses import JSONResponse

from .config import get_app_env


EXEMPT_LOCAL_AUTH_PATHS = {"/", "/health"}
DESTRUCTIVE_PUBLIC_PREFIXES = ("/api/laptops", "/api/history")

# Default public rate limits (requests per window_seconds per client IP)
RATE_LIMIT_RULES: Dict[str, Tuple[int, int]] = {
    "health": (240, 60),
    "network": (15, 60),
    "reports_pdf": (15, 60),
    "diagnostics_heavy": (30, 60),
    "diagnostics_light": (45, 60),
    "writes": (20, 60),
    "reads": (120, 60),
}


def get_local_auth_token() -> Optional[str]:
    """Return the per-launch local Electron bearer token if configured in environment."""
    token = os.getenv("LAPTOPLAB_LOCAL_TOKEN", "").strip()
    return token or None


def is_desktop_runtime() -> bool:
    """Return True when FastAPI was spawned by the local Electron desktop runtime."""
    return os.getenv("LAPTOPLAB_DESKTOP", "").strip().lower() in {"1", "true", "yes", "on"}


def is_public_destructive_allowed() -> bool:
    """Return True when DELETE mutations are permitted (local desktop/dev or explicit opt-in)."""
    if is_desktop_runtime() or get_app_env() != "production":
        return True
    return os.getenv("LAPTOPLAB_PUBLIC_ALLOW_DESTRUCTIVE", "").strip().lower() in {"1", "true", "yes", "on"}


def is_rate_limit_enabled() -> bool:
    """Return True when sliding-window rate limiting should enforce public traffic caps."""
    explicit = os.getenv("LAPTOPLAB_RATE_LIMIT_ENABLED", "").strip().lower()
    if explicit in {"1", "true", "yes", "on"}:
        return True
    if explicit in {"0", "false", "no", "off"}:
        return False
    return get_app_env() == "production" and not is_desktop_runtime()


def extract_client_ip(request: Request) -> str:
    """Resolve client IP safely behind Render's reverse proxy headers."""
    forwarded = request.headers.get("x-forwarded-for", "").strip()
    if forwarded:
        for candidate in forwarded.split(","):
            ip_str = candidate.strip()
            try:
                return str(ipaddress.ip_address(ip_str))
            except ValueError:
                continue

    real_ip = request.headers.get("x-real-ip", "").strip()
    if real_ip:
        try:
            return str(ipaddress.ip_address(real_ip))
        except ValueError:
            pass

    if request.client and request.client.host:
        try:
            return str(ipaddress.ip_address(request.client.host))
        except ValueError:
            return request.client.host[:64]

    return "unknown"


def classify_rate_bucket(method: str, path: str) -> str:
    """Map an HTTP method and path to a rate-limit bucket key."""
    if path in {"/", "/health"}:
        return "health"
    if path.startswith("/api/diagnostics/network"):
        return "network"
    if path.startswith("/api/reports/pdf"):
        return "reports_pdf"
    if path.startswith("/api/diagnostics/system") or path.startswith("/api/diagnostics/temperatures"):
        return "diagnostics_heavy"
    if path.startswith("/api/diagnostics"):
        return "diagnostics_light"
    if method.upper() in {"POST", "PUT", "PATCH", "DELETE"}:
        return "writes"
    return "reads"


class SlidingWindowRateLimiter:
    """Thread-safe in-memory sliding-window rate limiter keyed by (client_ip, bucket)."""

    def __init__(self, max_buckets: int = 4096) -> None:
        self._lock = threading.Lock()
        self._events: Dict[Tuple[str, str], Deque[float]] = {}
        self._max_buckets = max_buckets

    def reset(self) -> None:
        """Clear all tracked rate-limit buckets."""
        with self._lock:
            self._events.clear()

    def check(self, client_ip: str, bucket: str, limit: int, window_seconds: int) -> Tuple[bool, int, int]:
        """Record request if allowed; return (allowed, remaining, retry_after_seconds)."""
        now = time.monotonic()
        cutoff = now - window_seconds
        key = (client_ip, bucket)

        with self._lock:
            if len(self._events) >= self._max_buckets and key not in self._events:
                stale_keys = [
                    k for k, dq in self._events.items() if not dq or dq[-1] <= cutoff
                ]
                for stale_k in stale_keys:
                    self._events.pop(stale_k, None)
                if len(self._events) >= self._max_buckets:
                    oldest_key = next(iter(self._events))
                    self._events.pop(oldest_key, None)

            dq = self._events.get(key)
            if dq is None:
                dq = deque()
                self._events[key] = dq

            while dq and dq[0] <= cutoff:
                dq.popleft()

            if len(dq) >= limit:
                retry_after = max(1, int(window_seconds - (now - dq[0])) + 1)
                return False, 0, retry_after

            dq.append(now)
            remaining = max(0, limit - len(dq))
            return True, remaining, 0


rate_limiter = SlidingWindowRateLimiter()


def get_rate_limit_rules() -> Dict[str, Tuple[int, int]]:
    """Return active rate limit rules, allowing optional numeric overrides via env vars."""
    rules = dict(RATE_LIMIT_RULES)
    diag_override = os.getenv("LAPTOPLAB_RATE_LIMIT_DIAGNOSTICS", "").strip()
    writes_override = os.getenv("LAPTOPLAB_RATE_LIMIT_WRITES", "").strip()
    reads_override = os.getenv("LAPTOPLAB_RATE_LIMIT_READS", "").strip()

    if diag_override.isdigit() and int(diag_override) > 0:
        val = int(diag_override)
        rules["diagnostics_heavy"] = (val, 60)
        rules["network"] = (max(1, val // 2), 60)
        rules["reports_pdf"] = (max(1, val // 2), 60)
    if writes_override.isdigit() and int(writes_override) > 0:
        rules["writes"] = (int(writes_override), 60)
    if reads_override.isdigit() and int(reads_override) > 0:
        rules["reads"] = (int(reads_override), 60)
    return rules


async def security_dispatch(request: Request, call_next):
    """Enforce per-launch desktop authentication and public hosted safeguards."""
    method = request.method.upper()
    if method == "OPTIONS":
        return await call_next(request)

    path = request.url.path

    # 1. Local Electron per-launch authentication barrier
    local_token = get_local_auth_token()
    if local_token is not None and path not in EXEMPT_LOCAL_AUTH_PATHS:
        supplied = request.headers.get("x-laptoplab-token", "")
        if not supplied or not hmac.compare_digest(supplied, local_token):
            return JSONResponse(
                status_code=401,
                content={"detail": "Unauthorized: valid local LaptopLab desktop token required."},
            )

    # 2. Prevent unauthenticated destructive deletes on shared public production DB
    if method == "DELETE" and path.startswith(DESTRUCTIVE_PUBLIC_PREFIXES) and not is_public_destructive_allowed():
        return JSONResponse(
            status_code=403,
            content={
                "detail": (
                    "Delete operations are disabled on the public hosted API without authentication. "
                    "Use the LaptopLab desktop application locally for full catalog and history management."
                )
            },
        )

    # 3. Proxy-aware sliding-window rate limiting on public hosted API traffic
    limit_headers: Dict[str, str] = {}
    if is_rate_limit_enabled():
        bucket = classify_rate_bucket(method, path)
        rules = get_rate_limit_rules()
        limit, window_sec = rules[bucket]
        client_ip = extract_client_ip(request)
        allowed, remaining, retry_after = rate_limiter.check(client_ip, bucket, limit, window_sec)
        if not allowed:
            return JSONResponse(
                status_code=429,
                content={
                    "detail": f"Rate limit exceeded for {bucket}. Please retry in {retry_after}s.",
                    "retry_after_seconds": retry_after,
                },
                headers={
                    "Retry-After": str(retry_after),
                    "X-RateLimit-Limit": str(limit),
                    "X-RateLimit-Remaining": "0",
                },
            )
        limit_headers = {
            "X-RateLimit-Limit": str(limit),
            "X-RateLimit-Remaining": str(remaining),
        }

    response = await call_next(request)
    for header_name, header_value in limit_headers.items():
        response.headers[header_name] = header_value
    return response
