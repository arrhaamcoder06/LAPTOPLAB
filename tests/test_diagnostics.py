"""Tests for Milestone 3 hardware, system, and network diagnostics endpoints."""

import os
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

TEST_DB_PATH = Path(tempfile.gettempdir()) / "project_laptoplab_test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DB_PATH.as_posix()}"

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402
from app.services import network_service, system_info_service, temperature_service  # noqa: E402


def test_get_system_diagnostics_endpoint() -> None:
    """Verify /api/diagnostics/system returns structured OS, CPU, RAM, disk, battery, and GPU data."""
    with TestClient(app) as client:
        response = client.get("/api/diagnostics/system")
    assert response.status_code == 200
    payload = response.json()

    assert "collected_at" in payload
    assert set(["os", "cpu", "memory", "disks", "battery", "gpu", "unavailable_metrics"]).issubset(
        payload.keys()
    )
    assert payload["os"]["hostname"]
    assert payload["os"]["system"]
    assert payload["cpu"]["logical_cores"] is None or payload["cpu"]["logical_cores"] >= 1
    assert payload["memory"]["supported"] is True
    assert payload["memory"]["total_gb"] > 0
    assert isinstance(payload["disks"]["partitions"], list)
    assert isinstance(payload["unavailable_metrics"], list)


def test_individual_hardware_endpoints() -> None:
    """Verify /cpu, /memory, /disks, /battery, and /gpu endpoints return 200 with valid structure."""
    with TestClient(app) as client:
        cpu_res = client.get("/api/diagnostics/cpu")
        mem_res = client.get("/api/diagnostics/memory")
        disk_res = client.get("/api/diagnostics/disks")
        bat_res = client.get("/api/diagnostics/battery")
        gpu_res = client.get("/api/diagnostics/gpu")

    assert cpu_res.status_code == 200
    assert "processor_name" in cpu_res.json()

    assert mem_res.status_code == 200
    assert mem_res.json()["supported"] is True

    assert disk_res.status_code == 200
    assert "partitions" in disk_res.json()
    assert "summary" in disk_res.json()

    assert bat_res.status_code == 200
    assert "supported" in bat_res.json()

    assert gpu_res.status_code == 200
    assert "supported" in gpu_res.json()
    assert isinstance(gpu_res.json()["adapters"], list)


def test_battery_unavailable_graceful_fallback() -> None:
    """Verify battery service returns unsupported state instead of raising or inventing values."""
    with patch.object(system_info_service.psutil, "sensors_battery", return_value=None):
        result = system_info_service.get_battery_info()

    assert result["supported"] is False
    assert result["status"] == "unavailable"
    assert result["percent"] is None


def test_disk_permission_error_graceful_handling() -> None:
    """Verify disk service handles PermissionError on restricted mounts cleanly."""
    fake_part = SimpleNamespace(device="Z:\\", mountpoint="Z:\\", fstype="NTFS")
    with patch.object(system_info_service.psutil, "disk_partitions", return_value=[fake_part]), patch.object(
        system_info_service.psutil, "disk_usage", side_effect=PermissionError("Access denied")
    ):
        result = system_info_service.get_disk_info()

    assert result["supported"] is True
    assert len(result["partitions"]) == 1
    assert result["partitions"][0]["accessible"] is False
    assert result["partitions"][0]["status"] == "permission_denied_or_unready"
    assert result["summary"]["accessible_count"] == 0


def test_gpu_unavailable_graceful_fallback() -> None:
    """Verify GPU service returns supported=False when no GPU adapters are reported."""
    with patch.object(system_info_service, "_read_nvidia_smi_gpus", return_value=[]), patch.object(
        system_info_service, "_read_windows_gpus", return_value=[]
    ):
        result = system_info_service.get_gpu_info()

    assert result["supported"] is False
    assert result["adapters"] == []


def test_network_diagnostics_endpoint_mocked_probes() -> None:
    """Verify /api/diagnostics/network returns interfaces, DNS probe, and TCP latency probes."""
    mock_dns = {
        "ok": True,
        "hostname": "dns.google",
        "resolved_ip": "8.8.8.8",
        "latency_ms": 12.5,
        "error": None,
    }
    mock_tcp = {
        "label": "Cloudflare",
        "host": "1.1.1.1",
        "port": 443,
        "ok": True,
        "latency_ms": 18.0,
        "error": None,
    }
    with patch.object(network_service, "measure_dns_latency", return_value=mock_dns), patch.object(
        network_service, "measure_tcp_latency", return_value=mock_tcp
    ):
        with TestClient(app) as client:
            response = client.get("/api/diagnostics/network")

    assert response.status_code == 200
    data = response.json()
    assert data["internet_reachable"] is True
    assert data["average_tcp_latency_ms"] == 18.0
    assert data["dns_probe"]["ok"] is True
    assert len(data["tcp_probes"]) == 2
    assert data["interfaces"]["supported"] is True


def test_network_diagnostics_offline_graceful_fallback() -> None:
    """Verify network probes report unreachable cleanly when DNS and TCP sockets fail."""
    with patch.object(network_service.socket, "getaddrinfo", side_effect=OSError("DNS unreachable")), patch.object(
        network_service.socket, "create_connection", side_effect=OSError("Network unreachable")
    ):
        result = network_service.run_network_diagnostics()

    assert result["internet_reachable"] is False
    assert result["average_tcp_latency_ms"] is None
    assert result["dns_probe"]["ok"] is False
    assert all(probe["ok"] is False for probe in result["tcp_probes"])


def test_temperatures_endpoint_and_fields() -> None:
    """Verify /api/diagnostics/temperatures returns structured CPU and GPU sensor status."""
    with TestClient(app) as client:
        response = client.get("/api/diagnostics/temperatures")
    assert response.status_code == 200
    data = response.json()
    assert "checked_at" in data
    assert "temperature_available" in data["cpu"]
    assert "source" in data["cpu"]
    assert "gpu" in data


def test_windows_thermal_zone_conversion() -> None:
    """Verify Windows CIM ThermalZoneInformation converts tenths-of-Kelvin accurately."""
    fake_cim = {
        "thermal_zones": [{"Name": r"\_TZ.THM", "Temperature": 298, "HighPrecisionTemperature": 2982}],
        "lhm_sensors": [],
    }
    with patch.object(temperature_service.platform, "system", return_value="Windows"), patch.object(
        temperature_service, "_query_lhm_http", return_value=None
    ), patch.object(temperature_service, "_query_windows_cim_temperatures", return_value=fake_cim):
        res = temperature_service.read_cpu_temperature(SimpleNamespace())

    assert res["available"] is True
    assert res["celsius"] == 25.1
    assert "Thermal Zone" in res["source"]


def test_lhm_http_tree_extracts_cpu_and_gpu_temperatures() -> None:
    """Verify optional LibreHardwareMonitor JSON tree extracts CPU package and GPU core temps."""
    sample_lhm = {
        "Text": "Computer",
        "Children": [
            {
                "Text": "Intel Core i3-6006U",
                "ImageURL": "images_icon/cpu.png",
                "Children": [
                    {
                        "Text": "Temperatures",
                        "Children": [
                            {"Text": "CPU Package", "Value": "54.0 °C"},
                            {"Text": "Core #0", "Value": "52.5 °C"},
                        ],
                    }
                ],
            },
            {
                "Text": "NVIDIA GeForce RTX 4060",
                "ImageURL": "images_icon/nvidia.png",
                "Children": [
                    {
                        "Text": "Temperatures",
                        "Children": [{"Text": "GPU Core", "Value": "46.5 °C"}],
                    }
                ],
            },
        ],
    }

    with patch.object(temperature_service, "_query_lhm_http", return_value=sample_lhm):
        cpu_res = temperature_service.read_cpu_temperature(SimpleNamespace())
        gpu_res = temperature_service.enrich_gpu_temperatures(
            [{"name": "NVIDIA GeForce RTX 4060", "provider": "NVIDIA", "temperature_celsius": None}]
        )

    assert cpu_res["available"] is True
    assert cpu_res["celsius"] == 54.0
    assert "LibreHardwareMonitor" in cpu_res["source"]

    assert gpu_res[0]["vendor"] == "NVIDIA"
    assert gpu_res[0]["temperature_available"] is True
    assert gpu_res[0]["temperature_celsius"] == 46.5


def test_vendor_gpu_classification_and_unavailable_handling() -> None:
    """Verify AMD/Intel/NVIDIA classification and graceful Unavailable state when sensors absent."""
    fake_adapters = [
        {"name": "Intel(R) HD Graphics 520", "provider": "Intel Corporation", "temperature_celsius": None},
        {"name": "AMD Radeon RX 7800 XT", "provider": "Advanced Micro Devices", "temperature_celsius": None},
    ]
    with patch.object(temperature_service, "_query_lhm_http", return_value=None), patch.object(
        temperature_service, "_query_windows_cim_temperatures", return_value={"thermal_zones": [], "lhm_sensors": []}
    ), patch.object(temperature_service, "_query_amd_smi_temps", return_value=[]):
        enriched = temperature_service.enrich_gpu_temperatures(fake_adapters)

    assert enriched[0]["vendor"] == "Intel"
    assert enriched[0]["temperature_available"] is False
    assert enriched[0]["temperature_celsius"] is None
    assert enriched[0]["temperature_source"] == "Unavailable"

    assert enriched[1]["vendor"] == "AMD"
    assert enriched[1]["temperature_available"] is False
    assert enriched[1]["temperature_celsius"] is None


def test_cpu_temperature_unavailable_when_no_sensors() -> None:
    """Verify CPU temperature returns unavailable=False and never invents a reading."""
    with patch.object(temperature_service.platform, "system", return_value="Windows"), patch.object(
        temperature_service, "_query_lhm_http", return_value=None
    ), patch.object(
        temperature_service, "_query_windows_cim_temperatures", return_value={"thermal_zones": [], "lhm_sensors": []}
    ):
        res = temperature_service.read_cpu_temperature(SimpleNamespace())

    assert res["available"] is False
    assert res["celsius"] is None
    assert res["source"] == "Unavailable"


def test_temperature_sweep_deduplicates_shared_sensor_queries() -> None:
    """Verify CPU + GPU temperature enrichment shares one LHM HTTP and one Windows CIM probe per sweep."""
    temperature_service.clear_temperature_cache()
    with patch.object(temperature_service.platform, "system", return_value="Windows"), patch.object(
        temperature_service, "_query_lhm_http", return_value=None
    ) as mock_lhm, patch.object(
        temperature_service,
        "_query_windows_cim_temperatures",
        return_value={"thermal_zones": [], "lhm_sensors": []},
    ) as mock_cim, patch.object(
        system_info_service,
        "_read_nvidia_smi_gpus",
        return_value=[],
    ), patch.object(
        system_info_service,
        "_read_windows_gpus",
        return_value=[{"name": "Intel(R) HD Graphics 520", "provider": "Intel Corporation", "temperature_celsius": None}],
    ):
        summary = system_info_service.get_temperature_summary()

    assert summary["cpu"]["temperature_available"] is False
    assert summary["gpu"]["supported"] is True
    assert mock_lhm.call_count == 1
    assert mock_cim.call_count == 1
    temperature_service.clear_temperature_cache()
