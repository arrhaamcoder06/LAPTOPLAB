"""System and hardware diagnostics service using psutil and OS APIs."""

from datetime import datetime, timezone
import os
import platform
import shutil
import socket
import subprocess
import time
from typing import Any, Dict, List, Optional

import psutil

from .temperature_service import enrich_gpu_temperatures, read_cpu_temperature

try:
    import winreg  # type: ignore
except ImportError:  # pragma: no cover - non-Windows platforms
    winreg = None


def _bytes_to_gb(value: Optional[int]) -> Optional[float]:
    """Convert bytes to gibibytes rounded to two decimal places."""
    if value is None or value < 0:
        return None
    return round(value / (1024 ** 3), 2)


def _read_windows_cpu_name() -> Optional[str]:
    """Read the human-readable processor name from the Windows registry."""
    if winreg is None or platform.system() != "Windows":
        return None
    key_path = r"HARDWARE\DESCRIPTION\System\CentralProcessor\0"
    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, key_path) as key:
            name, _ = winreg.QueryValueEx(key, "ProcessorNameString")
            cleaned = str(name).strip()
            return cleaned or None
    except OSError:
        return None


def _read_windows_gpus() -> List[Dict[str, Any]]:
    """Detect display adapters from the Windows registry without spawning shells."""
    if winreg is None or platform.system() != "Windows":
        return []

    class_key_path = r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}"
    adapters: List[Dict[str, Any]] = []
    seen = set()

    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, class_key_path) as class_key:
            index = 0
            while True:
                try:
                    subkey_name = winreg.EnumKey(class_key, index)
                    index += 1
                except OSError:
                    break

                if not subkey_name.isdigit():
                    continue

                try:
                    with winreg.OpenKey(class_key, subkey_name) as subkey:
                        name = _query_reg_str(subkey, "DriverDesc")
                        if not name:
                            continue
                        driver_version = _query_reg_str(subkey, "DriverVersion")
                        provider = _query_reg_str(subkey, "ProviderName")
                        vram_mb = _query_reg_vram_mb(subkey)

                        dedup_key = (name, driver_version)
                        if dedup_key in seen:
                            continue
                        seen.add(dedup_key)

                        adapters.append(
                            {
                                "name": name,
                                "driver_version": driver_version,
                                "provider": provider,
                                "vram_mb": vram_mb,
                                "temperature_celsius": None,
                                "utilization_percent": None,
                                "source": "windows_registry",
                            }
                        )
                except OSError:
                    continue
    except OSError:
        return []

    return adapters


def _query_reg_str(key: Any, value_name: str) -> Optional[str]:
    """Safely read a string value from an open Windows registry key."""
    if winreg is None:
        return None
    try:
        val, _ = winreg.QueryValueEx(key, value_name)
        cleaned = str(val).strip()
        return cleaned or None
    except OSError:
        return None


def _query_reg_vram_mb(key: Any) -> Optional[int]:
    """Safely read dedicated VRAM size in MB from Windows display adapter registry."""
    if winreg is None:
        return None
    for reg_val in ("HardwareInformation.qwMemorySize", "HardwareInformation.MemorySize"):
        try:
            raw, _ = winreg.QueryValueEx(key, reg_val)
            if isinstance(raw, int) and raw > 0:
                return round(raw / (1024 ** 2))
            if isinstance(raw, bytes) and len(raw) in (4, 8):
                parsed = int.from_bytes(raw, byteorder="little", signed=False)
                if parsed > 0:
                    return round(parsed / (1024 ** 2))
        except OSError:
            continue
    return None


def _read_nvidia_smi_gpus() -> List[Dict[str, Any]]:
    """Query nvidia-smi if available on the host for NVIDIA adapter metadata."""
    binary = shutil.which("nvidia-smi")
    if not binary:
        return []
    try:
        proc = subprocess.run(
            [
                binary,
                "--query-gpu=name,driver_version,memory.total,temperature.gpu,utilization.gpu",
                "--format=csv,noheader,nounits",
            ],
            capture_output=True,
            text=True,
            timeout=3,
            check=False,
        )
        if proc.returncode != 0 or not proc.stdout.strip():
            return []

        adapters: List[Dict[str, Any]] = []
        for line in proc.stdout.strip().splitlines():
            parts = [p.strip() for p in line.split(",")]
            if len(parts) < 5:
                continue
            adapters.append(
                {
                    "name": parts[0],
                    "driver_version": parts[1] or None,
                    "provider": "NVIDIA",
                    "vram_mb": _safe_int(parts[2]),
                    "temperature_celsius": _safe_float(parts[3]),
                    "utilization_percent": _safe_float(parts[4]),
                    "source": "nvidia-smi",
                }
            )
        return adapters
    except (OSError, subprocess.SubprocessError):
        return []


def _safe_int(value: str) -> Optional[int]:
    try:
        return int(float(value))
    except (ValueError, TypeError):
        return None


def _safe_float(value: str) -> Optional[float]:
    try:
        return round(float(value), 1)
    except (ValueError, TypeError):
        return None


def get_os_info() -> Dict[str, Any]:
    """Collect operating system, hostname, architecture, and uptime information."""
    uptime_seconds: Optional[int] = None
    boot_time_iso: Optional[str] = None
    try:
        boot_ts = psutil.boot_time()
        uptime_seconds = max(0, int(time.time() - boot_ts))
        boot_time_iso = datetime.fromtimestamp(boot_ts, tz=timezone.utc).isoformat()
    except Exception:
        pass

    return {
        "system": platform.system() or "Unavailable",
        "release": platform.release() or "Unavailable",
        "version": platform.version() or "Unavailable",
        "platform": platform.platform() or "Unavailable",
        "architecture": platform.machine() or "Unavailable",
        "hostname": socket.gethostname() or "Unavailable",
        "python_version": platform.python_version(),
        "uptime_seconds": uptime_seconds,
        "boot_time": boot_time_iso,
    }


def get_cpu_info() -> Dict[str, Any]:
    """Collect processor identity, core counts, live usage, and frequency if supported."""
    processor_name = _read_windows_cpu_name() or (platform.processor() or "").strip() or "Unavailable"

    physical_cores: Optional[int] = None
    logical_cores: Optional[int] = None
    usage_percent: Optional[float] = None
    freq_data: Optional[Dict[str, Optional[float]]] = None
    temperature_celsius: Optional[float] = None

    try:
        physical_cores = psutil.cpu_count(logical=False)
        logical_cores = psutil.cpu_count(logical=True)
    except Exception:
        pass

    try:
        usage_percent = round(float(psutil.cpu_percent(interval=0.1)), 1)
    except Exception:
        pass

    try:
        freq = psutil.cpu_freq()
        if freq is not None:
            freq_data = {
                "current_mhz": round(freq.current, 1) if freq.current else None,
                "min_mhz": round(freq.min, 1) if freq.min else None,
                "max_mhz": round(freq.max, 1) if freq.max else None,
            }
    except Exception:
        freq_data = None

    temp_info = read_cpu_temperature(psutil)

    return {
        "processor_name": processor_name,
        "physical_cores": physical_cores,
        "logical_cores": logical_cores,
        "usage_percent": usage_percent,
        "frequency": freq_data,
        "temperature_celsius": temp_info["celsius"],
        "temperature_available": temp_info["available"],
        "temperature_source": temp_info["source"],
        "temperature_scope": temp_info["scope"],
        "temperature_note": temp_info.get("note"),
        "temperature_checked_at": temp_info.get("checked_at"),
    }


def get_memory_info() -> Dict[str, Any]:
    """Collect physical RAM and swap capacity and usage via psutil."""
    try:
        vm = psutil.virtual_memory()
        swap = psutil.swap_memory()
        return {
            "supported": True,
            "scope": "backend_server",
            "total_bytes": vm.total,
            "total_gb": _bytes_to_gb(vm.total),
            "available_gb": _bytes_to_gb(vm.available),
            "used_gb": _bytes_to_gb(vm.used),
            "percent_used": round(float(vm.percent), 1),
            "swap_total_gb": _bytes_to_gb(swap.total),
            "swap_used_gb": _bytes_to_gb(swap.used),
            "swap_percent_used": round(float(swap.percent), 1),
        }
    except Exception as exc:
        return {
            "supported": False,
            "error": str(exc),
            "total_bytes": None,
            "total_gb": None,
            "available_gb": None,
            "used_gb": None,
            "percent_used": None,
        }


def get_disk_info() -> Dict[str, Any]:
    """Collect partition capacities and available space, skipping unmounted media gracefully."""
    partitions_out: List[Dict[str, Any]] = []
    total_bytes = 0
    used_bytes = 0
    free_bytes = 0
    accessible_count = 0

    try:
        raw_partitions = psutil.disk_partitions(all=False)
    except Exception as exc:
        return {
            "supported": False,
            "error": str(exc),
            "partitions": [],
            "summary": {"accessible_count": 0, "total_gb": None, "used_gb": None, "free_gb": None},
        }

    for part in raw_partitions:
        # Skip empty removable/optical slots on Windows (e.g. fstype == "")
        if os.name == "nt" and not part.fstype:
            partitions_out.append(
                {
                    "device": part.device,
                    "mountpoint": part.mountpoint,
                    "fstype": part.fstype or None,
                    "accessible": False,
                    "status": "unmounted_or_no_media",
                    "total_gb": None,
                    "used_gb": None,
                    "free_gb": None,
                    "percent_used": None,
                }
            )
            continue

        try:
            usage = psutil.disk_usage(part.mountpoint)
            accessible_count += 1
            total_bytes += usage.total
            used_bytes += usage.used
            free_bytes += usage.free
            partitions_out.append(
                {
                    "device": part.device,
                    "mountpoint": part.mountpoint,
                    "fstype": part.fstype or None,
                    "accessible": True,
                    "status": "ok",
                    "total_gb": _bytes_to_gb(usage.total),
                    "used_gb": _bytes_to_gb(usage.used),
                    "free_gb": _bytes_to_gb(usage.free),
                    "percent_used": round(float(usage.percent), 1),
                }
            )
        except (PermissionError, OSError):
            partitions_out.append(
                {
                    "device": part.device,
                    "mountpoint": part.mountpoint,
                    "fstype": part.fstype or None,
                    "accessible": False,
                    "status": "permission_denied_or_unready",
                    "total_gb": None,
                    "used_gb": None,
                    "free_gb": None,
                    "percent_used": None,
                }
            )

    return {
        "supported": True,
        "partitions": partitions_out,
        "summary": {
            "accessible_count": accessible_count,
            "total_gb": _bytes_to_gb(total_bytes) if accessible_count > 0 else None,
            "used_gb": _bytes_to_gb(used_bytes) if accessible_count > 0 else None,
            "free_gb": _bytes_to_gb(free_bytes) if accessible_count > 0 else None,
        },
    }


def get_battery_info() -> Dict[str, Any]:
    """Collect battery charge, AC state, and estimated remaining time where supported."""
    try:
        battery = psutil.sensors_battery()
    except Exception as exc:
        return {
            "supported": False,
            "status": "unavailable",
            "reason": str(exc),
            "percent": None,
            "power_plugged": None,
            "secs_left": None,
            "wear_level_percent": None,
        }

    if battery is None:
        return {
            "supported": False,
            "status": "unavailable",
            "reason": "No battery detected or battery telemetry unsupported",
            "percent": None,
            "power_plugged": None,
            "secs_left": None,
            "wear_level_percent": None,
        }

    secs_left: Optional[int] = None
    time_note: Optional[str] = None
    if battery.secsleft == getattr(psutil, "POWER_TIME_UNLIMITED", -2):
        time_note = "Unlimited (AC connected)"
    elif battery.secsleft == getattr(psutil, "POWER_TIME_UNKNOWN", -1):
        time_note = "Calculating"
    elif isinstance(battery.secsleft, (int, float)) and battery.secsleft >= 0:
        secs_left = int(battery.secsleft)
        mins = secs_left // 60
        time_note = f"{mins // 60}h {mins % 60}m"

    percent = round(float(battery.percent), 1)
    if battery.power_plugged:
        state = "plugged_full" if percent >= 99.5 else "charging"
    else:
        state = "discharging"

    return {
        "supported": True,
        "status": state,
        "percent": percent,
        "power_plugged": bool(battery.power_plugged),
        "secs_left": secs_left,
        "time_remaining_note": time_note,
        "wear_level_percent": None,
    }


def get_gpu_info() -> Dict[str, Any]:
    """Identify installed GPU adapters via NVIDIA SMI or Windows registry."""
    nvidia_adapters = _read_nvidia_smi_gpus()
    win_adapters = _read_windows_gpus()

    adapters: List[Dict[str, Any]] = []
    if nvidia_adapters:
        adapters.extend(nvidia_adapters)
        nvidia_names = {a["name"].lower() for a in nvidia_adapters}
        for win_gpu in win_adapters:
            if win_gpu["name"].lower() not in nvidia_names:
                adapters.append(win_gpu)
    else:
        adapters.extend(win_adapters)

    if not adapters:
        return {
            "supported": False,
            "adapters": [],
            "reason": "No GPU adapter telemetry available from host OS",
        }

    return {
        "supported": True,
        "adapters": enrich_gpu_temperatures(adapters),
    }


def get_temperature_summary() -> Dict[str, Any]:
    """Return dedicated CPU/thermal-zone and GPU temperature status with timestamps."""
    cpu = get_cpu_info()
    gpu = get_gpu_info()
    return {
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "cpu": {
            "processor_name": cpu["processor_name"],
            "temperature_available": cpu["temperature_available"],
            "temperature_celsius": cpu["temperature_celsius"],
            "source": cpu["temperature_source"],
            "scope": cpu["temperature_scope"],
            "note": cpu.get("temperature_note"),
            "checked_at": cpu.get("temperature_checked_at"),
        },
        "gpu": gpu,
    }


def get_system_diagnostics() -> Dict[str, Any]:
    """Return full structured host hardware diagnostics without fabricating missing sensors."""
    os_info = get_os_info()
    cpu_info = get_cpu_info()
    memory_info = get_memory_info()
    disk_info = get_disk_info()
    battery_info = get_battery_info()
    gpu_info = get_gpu_info()

    unavailable_metrics: List[str] = []
    if not cpu_info["temperature_available"]:
        unavailable_metrics.append("CPU package temperature (not exposed by Windows psutil)")
    if not gpu_info["supported"] or all(a.get("temperature_celsius") is None for a in gpu_info["adapters"]):
        unavailable_metrics.append("GPU core temperature & live GPU utilization")
    if gpu_info["supported"] and all(a.get("vram_mb") is None for a in gpu_info["adapters"]):
        unavailable_metrics.append("Dedicated GPU VRAM capacity (not reported by driver registry)")
    unavailable_metrics.extend(
        [
            "Fan RPM & thermal throttling flags",
            "NVMe / SSD SMART wear & temperature",
            "Battery wear level & cycle count",
        ]
    )

    return {
        "collected_at": datetime.now(timezone.utc).isoformat(),
        "scope": "backend_server",
        "scope_note": "Hardware telemetry of the host running the FastAPI backend (not the visitor's browser device when deployed remotely).",
        "os": os_info,
        "cpu": cpu_info,
        "memory": memory_info,
        "disks": disk_info,
        "battery": battery_info,
        "gpu": gpu_info,
        "unavailable_metrics": unavailable_metrics,
    }
