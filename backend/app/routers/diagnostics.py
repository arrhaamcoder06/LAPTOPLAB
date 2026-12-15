"""Hardware, system, and network diagnostics API router."""

from typing import Any, Dict

from fastapi import APIRouter

from ..services.network_service import run_network_diagnostics
from ..services.system_info_service import (
    get_battery_info,
    get_cpu_info,
    get_disk_info,
    get_gpu_info,
    get_memory_info,
    get_system_diagnostics,
    get_temperature_summary,
)

router = APIRouter(prefix="/api/diagnostics", tags=["diagnostics"])


@router.get("/system")
def read_system_diagnostics() -> Dict[str, Any]:
    """Return full host OS, CPU, memory, disk, battery, and GPU diagnostics."""
    return get_system_diagnostics()


@router.get("/cpu")
def read_cpu_diagnostics() -> Dict[str, Any]:
    """Return processor identity, core counts, usage, and frequency."""
    return get_cpu_info()


@router.get("/memory")
def read_memory_diagnostics() -> Dict[str, Any]:
    """Return physical RAM and swap usage telemetry."""
    return get_memory_info()


@router.get("/disks")
def read_disk_diagnostics() -> Dict[str, Any]:
    """Return storage partition capacities and available space."""
    return get_disk_info()


@router.get("/battery")
def read_battery_diagnostics() -> Dict[str, Any]:
    """Return battery status and power state where supported."""
    return get_battery_info()


@router.get("/gpu")
def read_gpu_diagnostics() -> Dict[str, Any]:
    """Return GPU adapter identification where supported."""
    return get_gpu_info()


@router.get("/temperatures")
def read_temperature_diagnostics() -> Dict[str, Any]:
    """Return CPU and GPU temperature readings, sensor sources, and timestamps."""
    return get_temperature_summary()


@router.get("/network")
def read_network_diagnostics() -> Dict[str, Any]:
    """Run local interface inspection, DNS probe, and TCP latency checks."""
    return run_network_diagnostics()
