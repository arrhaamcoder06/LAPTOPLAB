"""Network interfaces, connectivity, and latency diagnostic service."""

from datetime import datetime, timezone
import socket
import time
from typing import Any, Dict, List, Optional, Tuple

import psutil

DEFAULT_TCP_TARGETS: List[Tuple[str, str, int]] = [
    ("Cloudflare", "1.1.1.1", 443),
    ("Google DNS", "8.8.8.8", 53),
]


def get_network_interfaces() -> Dict[str, Any]:
    """Inspect local network interfaces, link states, speeds, and IP addresses."""
    interfaces: List[Dict[str, Any]] = []

    try:
        addrs = psutil.net_if_addrs()
        stats = psutil.net_if_stats()
    except Exception as exc:
        return {"supported": False, "error": str(exc), "interfaces": []}

    for name, addr_list in addrs.items():
        stat = stats.get(name)
        ipv4_list: List[str] = []
        ipv6_list: List[str] = []

        for addr in addr_list:
            if addr.family == socket.AF_INET:
                ipv4_list.append(addr.address)
            elif addr.family == socket.AF_INET6:
                ipv6_list.append(addr.address.split("%")[0])

        if not ipv4_list and not ipv6_list:
            continue

        interfaces.append(
            {
                "name": name,
                "is_up": bool(stat.isup) if stat else None,
                "speed_mbps": stat.speed if stat and stat.speed > 0 else None,
                "mtu": stat.mtu if stat else None,
                "ipv4": ipv4_list,
                "ipv6": ipv6_list,
            }
        )

    io_summary: Optional[Dict[str, int]] = None
    try:
        counters = psutil.net_io_counters()
        if counters is not None:
            io_summary = {
                "bytes_sent": counters.bytes_sent,
                "bytes_recv": counters.bytes_recv,
            }
    except Exception:
        io_summary = None

    return {
        "supported": True,
        "interfaces": interfaces,
        "io_counters": io_summary,
    }


def measure_dns_latency(hostname: str = "dns.google") -> Dict[str, Any]:
    """Measure DNS resolution latency for a hostname."""
    started = time.perf_counter()
    try:
        results = socket.getaddrinfo(hostname, 443, type=socket.SOCK_STREAM)
        elapsed_ms = round((time.perf_counter() - started) * 1000, 2)
        resolved_ip = results[0][4][0] if results else None
        return {
            "ok": True,
            "hostname": hostname,
            "resolved_ip": resolved_ip,
            "latency_ms": elapsed_ms,
            "error": None,
        }
    except OSError as exc:
        return {
            "ok": False,
            "hostname": hostname,
            "resolved_ip": None,
            "latency_ms": None,
            "error": str(exc),
        }


def measure_tcp_latency(label: str, host: str, port: int, timeout_sec: float = 2.0) -> Dict[str, Any]:
    """Measure TCP handshake latency to a remote endpoint."""
    started = time.perf_counter()
    try:
        with socket.create_connection((host, port), timeout=timeout_sec):
            elapsed_ms = round((time.perf_counter() - started) * 1000, 2)
        return {
            "label": label,
            "host": host,
            "port": port,
            "ok": True,
            "latency_ms": elapsed_ms,
            "error": None,
        }
    except OSError as exc:
        return {
            "label": label,
            "host": host,
            "port": port,
            "ok": False,
            "latency_ms": None,
            "error": str(exc),
        }


def run_network_diagnostics() -> Dict[str, Any]:
    """Run local interface inspection, DNS probe, and TCP latency probes."""
    interface_info = get_network_interfaces()
    dns_probe = measure_dns_latency("dns.google")
    tcp_probes = [measure_tcp_latency(label, host, port) for label, host, port in DEFAULT_TCP_TARGETS]

    successful_latencies = [p["latency_ms"] for p in tcp_probes if p["ok"] and p["latency_ms"] is not None]
    avg_latency_ms = (
        round(sum(successful_latencies) / len(successful_latencies), 2)
        if successful_latencies
        else None
    )

    return {
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "internet_reachable": bool(successful_latencies) or dns_probe["ok"],
        "average_tcp_latency_ms": avg_latency_ms,
        "dns_probe": dns_probe,
        "tcp_probes": tcp_probes,
        "interfaces": interface_info,
    }
