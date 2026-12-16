"""Windows & cross-platform CPU/GPU temperature detection service.

Priority order (never fabricates readings):
1. Native OS / vendor interfaces (psutil.sensors_temperatures, nvidia-smi, rocm-smi).
2. Optional local LibreHardwareMonitor / OpenHardwareMonitor (HTTP JSON or WMI).
3. Non-admin Windows ACPI Thermal Zone performance counter (Win32_PerfFormattedData_Counters_ThermalZoneInformation).
4. Elevated WMI MSAcpi_ThermalZoneTemperature (only if process has permission).
"""

from datetime import datetime, timezone
import json
import os
import platform
import shutil
import subprocess
import threading
import time
from typing import Any, Dict, List, Optional
import urllib.error
import urllib.request


_CREATE_NO_WINDOW = 0x08000000 if os.name == "nt" else 0
_PROBE_CACHE_TTL_SEC = 3.0
_CACHE_LOCK = threading.Lock()
_LHM_HTTP_CACHE: Dict[str, Any] = {"key": None, "expires_at": 0.0, "value": None}
_CIM_TEMP_CACHE: Dict[str, Any] = {"key": None, "expires_at": 0.0, "value": None}


def clear_temperature_cache() -> None:
    """Reset the short-lived sensor probe cache (primarily for tests)."""
    with _CACHE_LOCK:
        _LHM_HTTP_CACHE.update({"key": None, "expires_at": 0.0, "value": None})
        _CIM_TEMP_CACHE.update({"key": None, "expires_at": 0.0, "value": None})


def _get_cached_lhm_tree() -> Optional[Dict[str, Any]]:
    """Return LHM HTTP tree using a short-lived cache keyed by function identity and URL."""
    lhm_url = os.getenv("LHM_URL", "http://127.0.0.1:8085/data.json").strip()
    cache_key = (id(_query_lhm_http), lhm_url)
    now = time.monotonic()
    with _CACHE_LOCK:
        if _LHM_HTTP_CACHE["key"] == cache_key and now < _LHM_HTTP_CACHE["expires_at"]:
            return _LHM_HTTP_CACHE["value"]

    value = _query_lhm_http()
    with _CACHE_LOCK:
        _LHM_HTTP_CACHE.update(
            {
                "key": cache_key,
                "expires_at": time.monotonic() + _PROBE_CACHE_TTL_SEC,
                "value": value,
            }
        )
    return value


def _get_cached_windows_cim_temperatures() -> Dict[str, Any]:
    """Return Windows CIM temperature probes with short TTL deduplication within sweeps."""
    cache_key = id(_query_windows_cim_temperatures)
    now = time.monotonic()
    with _CACHE_LOCK:
        if _CIM_TEMP_CACHE["key"] == cache_key and now < _CIM_TEMP_CACHE["expires_at"]:
            cached = _CIM_TEMP_CACHE["value"]
            if isinstance(cached, dict):
                return cached

    value = _query_windows_cim_temperatures()
    with _CACHE_LOCK:
        _CIM_TEMP_CACHE.update(
            {
                "key": cache_key,
                "expires_at": time.monotonic() + _PROBE_CACHE_TTL_SEC,
                "value": value,
            }
        )
    return value


def _is_realistic_celsius(value: Optional[float]) -> bool:
    """Return True if a temperature reading is physically plausible."""
    return value is not None and -20.0 <= value <= 125.0


def _kelvin_to_celsius(raw_kelvin: Optional[float]) -> Optional[float]:
    if raw_kelvin is None:
        return None
    celsius = round(float(raw_kelvin) - 273.15, 1)
    return celsius if _is_realistic_celsius(celsius) else None


def _tenths_kelvin_to_celsius(raw_tenths_kelvin: Optional[float]) -> Optional[float]:
    if raw_tenths_kelvin is None:
        return None
    celsius = round((float(raw_tenths_kelvin) / 10.0) - 273.15, 1)
    return celsius if _is_realistic_celsius(celsius) else None


def classify_gpu_vendor(name: str, provider: Optional[str] = None) -> str:
    """Classify GPU vendor as NVIDIA, AMD, Intel, or Other."""
    combined = f"{name or ''} {provider or ''}".lower()
    if "nvidia" in combined or "geforce" in combined or "quadro" in combined or "rtx" in combined or "gtx" in combined:
        return "NVIDIA"
    if "amd" in combined or "radeon" in combined or "advanced micro devices" in combined:
        return "AMD"
    if "intel" in combined or "uhd graphics" in combined or "hd graphics" in combined or "iris" in combined or "arc" in combined:
        return "Intel"
    return "Other"


def _query_lhm_http() -> Optional[Dict[str, Any]]:
    """Query optional local LibreHardwareMonitor web server JSON if running."""
    lhm_url = os.getenv("LHM_URL", "http://127.0.0.1:8085/data.json").strip()
    if not lhm_url:
        return None
    try:
        req = urllib.request.Request(lhm_url, headers={"Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=0.4) as resp:
            if resp.status != 200:
                return None
            data = json.loads(resp.read().decode("utf-8", errors="replace"))
            return data if isinstance(data, dict) else None
    except (OSError, urllib.error.URLError, ValueError):
        return None


def _parse_lhm_temp_value(val_str: Any) -> Optional[float]:
    """Parse LHM string like '48.5 °C' or numeric float into Celsius."""
    if isinstance(val_str, (int, float)):
        val = round(float(val_str), 1)
        return val if _is_realistic_celsius(val) else None
    if not isinstance(val_str, str):
        return None
    cleaned = val_str.replace("°C", "").replace("C", "").strip().replace(",", ".")
    try:
        val = round(float(cleaned.split()[0]), 1)
        return val if _is_realistic_celsius(val) else None
    except (ValueError, IndexError):
        return None


def _extract_lhm_http_temps(tree: Dict[str, Any]) -> Dict[str, Any]:
    """Walk LibreHardwareMonitor JSON tree for CPU and GPU temperature sensors."""
    cpu_temps: List[Dict[str, Any]] = []
    gpu_temps: List[Dict[str, Any]] = []

    def walk(node: Dict[str, Any], hardware_hint: str = "") -> None:
        text = str(node.get("Text", ""))
        image_url = str(node.get("ImageURL", "")).lower()
        next_hint = hardware_hint
        if "cpu" in image_url or "intel core" in text.lower() or "amd ryzen" in text.lower():
            next_hint = f"cpu:{text}"
        elif "nvidia" in image_url or "ati" in image_url or "gpu" in image_url or "radeon" in text.lower() or "geforce" in text.lower() or "uhd graphics" in text.lower() or "hd graphics" in text.lower():
            next_hint = f"gpu:{text}"

        if text.lower() == "temperatures":
            for sensor in node.get("Children", []) or []:
                s_name = str(sensor.get("Text", ""))
                s_val = _parse_lhm_temp_value(sensor.get("Value"))
                if s_val is None:
                    continue
                entry = {"name": s_name, "celsius": s_val, "hardware": next_hint.split(":", 1)[-1]}
                if next_hint.startswith("cpu:"):
                    cpu_temps.append(entry)
                elif next_hint.startswith("gpu:"):
                    gpu_temps.append(entry)
            return

        for child in node.get("Children", []) or []:
            if isinstance(child, dict):
                walk(child, next_hint)

    walk(tree)
    return {"cpu": cpu_temps, "gpu": gpu_temps}


def _run_powershell_json(ps_script: str, timeout_sec: float = 3.0) -> Any:
    """Execute a short non-interactive PowerShell query returning JSON or None."""
    if platform.system() != "Windows":
        return None
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=timeout_sec,
            creationflags=_CREATE_NO_WINDOW,
            check=False,
        )
        out = proc.stdout.strip()
        if proc.returncode != 0 or not out:
            return None
        return json.loads(out)
    except (OSError, subprocess.SubprocessError, ValueError):
        return None


def _query_windows_cim_temperatures() -> Dict[str, Any]:
    """Query non-admin ThermalZoneInformation and optional LHM/OHM WMI namespaces."""
    ps_script = (
        "$result = @{ thermal_zones = @(); lhm_sensors = @() }; "
        "try { "
        "  $tz = Get-CimInstance -Namespace root\\CIMV2 -ClassName Win32_PerfFormattedData_Counters_ThermalZoneInformation -ErrorAction Stop | "
        "    Select-Object Name, Temperature, HighPrecisionTemperature; "
        "  if ($tz) { $result.thermal_zones = @($tz) } "
        "} catch {}; "
        "foreach ($ns in @('root\\LibreHardwareMonitor', 'root\\OpenHardwareMonitor')) { "
        "  try { "
        "    $sensors = Get-CimInstance -Namespace $ns -ClassName Sensor -ErrorAction Stop | "
        "      Where-Object { $_.SensorType -eq 'Temperature' } | "
        "      Select-Object Name, Value, Parent; "
        "    if ($sensors) { $result.lhm_sensors = @($sensors); break } "
        "  } catch {} "
        "}; "
        "$result | ConvertTo-Json -Depth 4 -Compress"
    )
    data = _run_powershell_json(ps_script, timeout_sec=3.5)
    if not isinstance(data, dict):
        return {"thermal_zones": [], "lhm_sensors": []}
    return {
        "thermal_zones": data.get("thermal_zones") or [],
        "lhm_sensors": data.get("lhm_sensors") or [],
    }


def _query_amd_smi_temps() -> List[Dict[str, Any]]:
    """Query rocm-smi or amd-smi if present on the host."""
    for binary_name in ("amd-smi", "rocm-smi"):
        binary = shutil.which(binary_name)
        if not binary:
            continue
        try:
            args = [binary, "metric", "-t", "--json"] if binary_name == "amd-smi" else [binary, "--showtemp", "--json"]
            proc = subprocess.run(
                args,
                capture_output=True,
                text=True,
                timeout=2.5,
                creationflags=_CREATE_NO_WINDOW,
                check=False,
            )
            if proc.returncode != 0 or not proc.stdout.strip():
                continue
            parsed = json.loads(proc.stdout)
            temps: List[Dict[str, Any]] = []
            if isinstance(parsed, dict):
                for key, card in parsed.items():
                    if not isinstance(card, dict):
                        continue
                    for field, val in card.items():
                        if "temp" in field.lower():
                            c_val = _parse_lhm_temp_value(val)
                            if c_val is not None:
                                temps.append({"name": key, "celsius": c_val, "source": binary_name})
                                break
            if temps:
                return temps
        except (OSError, subprocess.SubprocessError, ValueError):
            continue
    return []


def read_cpu_temperature(psutil_module: Any) -> Dict[str, Any]:
    """Detect CPU or Windows ACPI thermal zone temperature without fabricating readings."""
    checked_at = datetime.now(timezone.utc).isoformat()

    # 1. Cross-platform psutil.sensors_temperatures (Linux / supported OS)
    sensors_temp_fn = getattr(psutil_module, "sensors_temperatures", None)
    if callable(sensors_temp_fn):
        try:
            temps = sensors_temp_fn() or {}
            preferred_chips = ("coretemp", "k10temp", "zenpower", "cpu_thermal", "acpitz")
            ordered_keys = [k for k in preferred_chips if k in temps] + [k for k in temps if k not in preferred_chips]
            for chip in ordered_keys:
                entries = temps.get(chip) or []
                for entry in entries:
                    cur = getattr(entry, "current", None)
                    if cur is not None and _is_realistic_celsius(float(cur)):
                        return {
                            "available": True,
                            "celsius": round(float(cur), 1),
                            "source": f"psutil ({chip})",
                            "scope": "CPU Package / Core",
                            "note": None,
                            "checked_at": checked_at,
                        }
        except Exception:
            pass

    # 2. Optional LibreHardwareMonitor HTTP JSON server
    lhm_tree = _get_cached_lhm_tree()
    if lhm_tree:
        extracted = _extract_lhm_http_temps(lhm_tree)
        if extracted["cpu"]:
            preferred = next(
                (t for t in extracted["cpu"] if "package" in t["name"].lower() or "tctl" in t["name"].lower()),
                extracted["cpu"][0],
            )
            return {
                "available": True,
                "celsius": preferred["celsius"],
                "source": f"LibreHardwareMonitor ({preferred['name']})",
                "scope": "CPU Package / Core",
                "note": None,
                "checked_at": checked_at,
            }

    # 3. Windows CIM: LibreHardwareMonitor/OpenHardwareMonitor WMI or non-admin ACPI ThermalZoneInformation
    if platform.system() == "Windows":
        cim_data = _get_cached_windows_cim_temperatures()

        lhm_sensors = cim_data.get("lhm_sensors") or []
        cpu_lhm = [
            s
            for s in lhm_sensors
            if isinstance(s, dict)
            and any(tok in str(s.get("Name", "")).lower() for tok in ("cpu", "core", "package", "tctl", "tdie"))
            and _is_realistic_celsius(_parse_lhm_temp_value(s.get("Value")))
        ]
        if cpu_lhm:
            preferred = next(
                (s for s in cpu_lhm if "package" in str(s.get("Name", "")).lower()),
                cpu_lhm[0],
            )
            return {
                "available": True,
                "celsius": _parse_lhm_temp_value(preferred.get("Value")),
                "source": f"LHM WMI ({preferred.get('Name')})",
                "scope": "CPU Package / Core",
                "note": None,
                "checked_at": checked_at,
            }

        for tz in cim_data.get("thermal_zones") or []:
            if not isinstance(tz, dict):
                continue
            hp_temp = _tenths_kelvin_to_celsius(tz.get("HighPrecisionTemperature"))
            std_temp = _kelvin_to_celsius(tz.get("Temperature"))
            celsius = hp_temp if hp_temp is not None else std_temp
            if celsius is not None:
                zone_name = str(tz.get("Name") or "ThermalZone").strip()
                return {
                    "available": True,
                    "celsius": celsius,
                    "source": f"Windows ACPI Thermal Zone ({zone_name})",
                    "scope": "ACPI Thermal Zone",
                    "note": "Read via non-admin Windows CIM ThermalZoneInformation; run LibreHardwareMonitor locally for per-core Intel/AMD PECI temps.",
                    "checked_at": checked_at,
                }

    return {
        "available": False,
        "celsius": None,
        "source": "Unavailable",
        "scope": "Unavailable",
        "note": "Host OS did not expose CPU thermal sensors without elevation. Run LibreHardwareMonitor locally for MSR/PECI temperatures.",
        "checked_at": checked_at,
    }


def enrich_gpu_temperatures(adapters: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Populate vendor classification and real GPU temperatures where supported."""
    checked_at = datetime.now(timezone.utc).isoformat()
    if not adapters:
        return []

    lhm_gpu_temps: List[Dict[str, Any]] = []
    needs_temp_fallback = any(a.get("temperature_celsius") is None for a in adapters)
    if needs_temp_fallback:
        lhm_tree = _get_cached_lhm_tree()
        if lhm_tree:
            lhm_gpu_temps = _extract_lhm_http_temps(lhm_tree).get("gpu") or []

        if not lhm_gpu_temps and platform.system() == "Windows":
            cim_data = _get_cached_windows_cim_temperatures()
            for s in cim_data.get("lhm_sensors") or []:
                if not isinstance(s, dict):
                    continue
                name_low = str(s.get("Name", "")).lower()
                if "gpu" in name_low:
                    val = _parse_lhm_temp_value(s.get("Value"))
                    if val is not None:
                        lhm_gpu_temps.append({"name": s.get("Name"), "celsius": val, "source": "LHM WMI"})

    amd_temps = (
        _query_amd_smi_temps()
        if needs_temp_fallback and any(classify_gpu_vendor(a.get("name", ""), a.get("provider")) == "AMD" for a in adapters)
        else []
    )

    enriched: List[Dict[str, Any]] = []
    for adapter in adapters:
        copy_item = dict(adapter)
        vendor = classify_gpu_vendor(copy_item.get("name", ""), copy_item.get("provider"))
        copy_item["vendor"] = vendor
        copy_item["checked_at"] = checked_at

        if copy_item.get("temperature_celsius") is not None:
            copy_item["temperature_available"] = True
            copy_item["temperature_source"] = copy_item.get("source", "nvidia-smi")
        elif vendor == "AMD" and amd_temps:
            copy_item["temperature_celsius"] = amd_temps[0]["celsius"]
            copy_item["temperature_available"] = True
            copy_item["temperature_source"] = amd_temps[0]["source"]
        elif lhm_gpu_temps:
            preferred = next(
                (t for t in lhm_gpu_temps if "core" in str(t.get("name", "")).lower()),
                lhm_gpu_temps[0],
            )
            copy_item["temperature_celsius"] = preferred["celsius"]
            copy_item["temperature_available"] = True
            copy_item["temperature_source"] = preferred.get("source", f"LibreHardwareMonitor ({preferred['name']})")
        else:
            copy_item["temperature_celsius"] = None
            copy_item["temperature_available"] = False
            copy_item["temperature_source"] = "Unavailable"
            if vendor == "Intel":
                copy_item["temperature_note"] = "Intel integrated GPU temperature is not exposed via standard non-admin Windows drivers."
            elif vendor == "AMD":
                copy_item["temperature_note"] = "AMD GPU temperature requires amd-smi/rocm-smi or LibreHardwareMonitor."
            elif vendor == "NVIDIA":
                copy_item["temperature_note"] = "NVIDIA temperature requires nvidia-smi or LibreHardwareMonitor."
            else:
                copy_item["temperature_note"] = "GPU thermal sensor unavailable on this host."

        enriched.append(copy_item)

    return enriched
