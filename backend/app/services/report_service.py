"""PDF Health Report generator using fpdf2 with a gaming-inspired dark graphite layout."""

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from fpdf import FPDF
from pydantic import BaseModel
from sqlalchemy.orm import Session

from .history_service import (
    TestHistoryCreate,
    create_history_entry,
    get_latest_benchmarks_from_history,
)
from .network_service import run_network_diagnostics
from .system_info_service import get_system_diagnostics


class ReportGenerateRequest(BaseModel):
    """Optional client-supplied telemetry (visitor device, display, benchmarks) for PDF generation."""

    title: str = "LAPTOPLAB System Health Report"
    visitor_device: Optional[Dict[str, Any]] = None
    display: Optional[Dict[str, Any]] = None
    network: Optional[Dict[str, Any]] = None
    benchmarks: Optional[Dict[str, Any]] = None
    save_snapshot: bool = True


def _pick_first(mapping: Dict[str, Any], *keys: str) -> Any:
    """Return the first non-None value matching any candidate key."""
    for key in keys:
        if key in mapping and mapping[key] is not None:
            return mapping[key]
    return None


def _pdf_safe(value: Any) -> str:
    """Convert any value to a Latin-1 safe string for fpdf2 core fonts."""
    if value is None:
        return "Unavailable"
    text = str(value)
    replacements = {
        "\u2192": "->",
        "\u2014": "--",
        "\u2013": "-",
        "\u00b7": "|",
        "\u2022": "*",
        "\u00b0": " deg",
    }
    for src, dst in replacements.items():
        text = text.replace(src, dst)
    return text.encode("latin-1", errors="replace").decode("latin-1")


def _format_uptime(seconds: Optional[int]) -> str:
    if seconds is None:
        return "Unavailable"
    hours, rem = divmod(int(seconds), 3600)
    mins, secs = divmod(rem, 60)
    return f"{hours}h {mins}m {secs}s"


class GamingReportPDF(FPDF):
    """Custom FPDF document styled in LAPTOPLAB dark graphite with neon accents."""

    def __init__(self, generated_at_str: str) -> None:
        super().__init__(orientation="P", unit="mm", format="A4")
        self.generated_at_str = generated_at_str
        self.set_auto_page_break(auto=True, margin=16)

    def header(self) -> None:
        # Dark graphite full-page backdrop
        self.set_fill_color(11, 15, 24)
        self.rect(0, 0, self.w, self.h, style="F")

        # Top RGB accent gradient bars (cyan -> electric blue -> purple)
        self.set_fill_color(0, 240, 255)
        self.rect(0, 0, self.w / 3, 2.2, style="F")
        self.set_fill_color(41, 121, 255)
        self.rect(self.w / 3, 0, self.w / 3, 2.2, style="F")
        self.set_fill_color(168, 85, 247)
        self.rect((self.w / 3) * 2, 0, self.w / 3 + 1, 2.2, style="F")

        # Header banner
        self.set_fill_color(20, 26, 41)
        self.rect(10, 6, self.w - 20, 18, style="F")
        self.set_draw_color(0, 240, 255)
        self.rect(10, 6, self.w - 20, 18, style="D")

        self.set_xy(14, 9)
        self.set_font("Helvetica", "B", 13)
        self.set_text_color(0, 240, 255)
        self.cell(90, 6, "LAPTOPLAB // HEALTH REPORT")

        self.set_font("Helvetica", "", 8.5)
        self.set_text_color(154, 167, 194)
        self.cell(0, 6, _pdf_safe(f"Generated: {self.generated_at_str}"), align="R", new_x="LMARGIN", new_y="NEXT")

        self.set_x(14)
        self.set_font("Helvetica", "", 8.5)
        self.set_text_color(200, 210, 230)
        self.cell(0, 5, "Verified Hardware Diagnostics, Browser Telemetry & Benchmark Summary", new_x="LMARGIN", new_y="NEXT")
        self.set_y(28)

    def footer(self) -> None:
        self.set_y(-12)
        self.set_font("Helvetica", "", 8)
        self.set_text_color(115, 130, 160)
        self.cell(0, 6, _pdf_safe(f"PROJECT_LAPTOPLAB | Page {self.page_no()}/{{nb}} | Honest Telemetry (No Fabricated Metrics)"), align="C")

    def add_section(self, title: str, rows: List[Tuple[str, str, bool]], accent_rgb: Tuple[int, int, int] = (0, 240, 255)) -> None:
        """Render a dark graphite section card with key-value rows."""
        needed_height = 10 + max(1, len(rows)) * 6.5
        if self.get_y() + needed_height > self.h - 18:
            self.add_page()

        start_y = self.get_y()
        # Section header strip
        self.set_fill_color(24, 32, 50)
        self.set_draw_color(*accent_rgb)
        self.rect(10, start_y, self.w - 20, 7.5, style="FD")

        self.set_xy(13, start_y + 1.3)
        self.set_font("Helvetica", "B", 9.5)
        self.set_text_color(*accent_rgb)
        self.cell(0, 5, _pdf_safe(title.upper()), new_x="LMARGIN", new_y="NEXT")

        row_y = start_y + 7.5
        for idx, (label, val, available) in enumerate(rows):
            if row_y + 7 > self.h - 16:
                self.add_page()
                row_y = self.get_y()

            bg = (17, 22, 35) if idx % 2 == 0 else (20, 26, 40)
            self.set_fill_color(*bg)
            self.set_draw_color(45, 56, 80)
            self.rect(10, row_y, self.w - 20, 6.5, style="FD")

            self.set_xy(13, row_y + 1)
            self.set_font("Helvetica", "", 8.5)
            self.set_text_color(160, 175, 200)
            self.cell(62, 4.5, _pdf_safe(label)[:36])

            self.set_font("Helvetica", "B" if not available else "", 8.5)
            if available:
                self.set_text_color(238, 242, 255)
            else:
                self.set_text_color(251, 191, 36)  # Amber highlight for Unavailable
            self.cell(0, 4.5, _pdf_safe(val)[:85], align="R")
            row_y += 6.5

        self.set_y(row_y + 3.5)


def build_health_report_bundle(
    db: Session,
    req: Optional[ReportGenerateRequest] = None,
) -> Tuple[bytes, str]:
    """Collect real diagnostics, merge client display/benchmark data, and render PDF bytes."""
    request = req or ReportGenerateRequest()
    now_utc = datetime.now(timezone.utc)
    generated_str = now_utc.strftime("%Y-%m-%d %H:%M:%S UTC")

    sys_diag = get_system_diagnostics()
    net_diag = request.network if (request.network and not request.network.get("error")) else run_network_diagnostics()

    # Merge client benchmark payload or fall back to latest SQLite benchmark entries
    db_benchmarks = get_latest_benchmarks_from_history(db)
    req_bench = request.benchmarks or {}
    cpu_bench = req_bench.get("cpu") or db_benchmarks.get("cpu")
    ram_bench = req_bench.get("ram") or db_benchmarks.get("ram")

    os_info = sys_diag["os"]
    cpu_info = sys_diag["cpu"]
    mem_info = sys_diag["memory"]
    disk_info = sys_diag["disks"]
    bat_info = sys_diag["battery"]
    gpu_info = sys_diag["gpu"]

    pdf = GamingReportPDF(generated_at_str=generated_str)
    pdf.alias_nb_pages()
    pdf.add_page()

    # 0. Visitor Device Summary (Browser-Reported Only)
    visitor = request.visitor_device or {}
    if visitor:
        v_ram = _pick_first(visitor, "deviceMemoryGb", "ram_gb_approx")
        v_ram_note = _pick_first(visitor, "ramNote", "ram_note")
        if v_ram is not None:
            note_suffix = v_ram_note or "Browser Estimate - capped at 8 GB by spec"
            v_ram_str = f"~{v_ram} GB ({note_suffix})"
        else:
            v_ram_str = str(v_ram_note) if v_ram_note else "Unavailable"

        v_cpu = _pick_first(visitor, "cpuThreads", "cpu_threads")
        v_cpu_str = f"{v_cpu} logical threads (Browser API)" if v_cpu is not None else "Unavailable"

        raw_gpu = _pick_first(visitor, "gpuRenderer", "gpu_renderer")
        v_gpu = str(raw_gpu) if raw_gpu else "Unavailable"

        bat_supported = bool(_pick_first(visitor, "batterySupported", "battery_supported"))
        bat_pct = _pick_first(visitor, "batteryLevelPct", "battery_level_pct")
        bat_charging = bool(_pick_first(visitor, "batteryCharging", "battery_charging"))
        v_bat = (
            f"{bat_pct}% ({'Charging' if bat_charging else 'Discharging'})"
            if bat_supported and bat_pct is not None
            else "Unavailable"
        )
        pdf.add_section(
            "0. Visitor Device (Browser Probes Only)",
            [
                ("Visitor Device RAM", v_ram_str, v_ram is not None),
                ("Visitor Logical CPU Threads", v_cpu_str, v_cpu is not None),
                ("Visitor WebGL GPU Renderer", v_gpu, bool(raw_gpu)),
                ("Visitor Battery (Browser API)", v_bat, bat_supported and bat_pct is not None),
            ],
            accent_rgb=(0, 240, 255),
        )

    # 1. Backend Server System Information
    pdf.add_section(
        "1. Backend Server System Information",
        [
            ("Telemetry Scope", "Backend Server Host (Render / Local API Host)", True),
            ("Operating System", f"{os_info['system']} {os_info['release']} ({os_info['architecture']})", True),
            ("Platform Build", os_info["platform"], True),
            ("Hostname", os_info["hostname"], True),
            ("System Uptime", _format_uptime(os_info.get("uptime_seconds")), os_info.get("uptime_seconds") is not None),
            ("Python Runtime", os_info["python_version"], True),
        ],
        accent_rgb=(0, 240, 255),
    )

    # 2. Backend Server CPU Information & Usage
    freq = cpu_info.get("frequency") or {}
    freq_str = f"{round(freq['current_mhz'])} MHz" if freq.get("current_mhz") else "Unavailable"
    cpu_temp_str = (
        f"{cpu_info['temperature_celsius']} deg C ({cpu_info.get('temperature_source', 'Sensor')})"
        if cpu_info.get("temperature_available")
        else "Unavailable (Not exposed on host)"
    )
    pdf.add_section(
        "2. Backend Server Processor (CPU) & Usage",
        [
            ("Processor Model", cpu_info["processor_name"], cpu_info["processor_name"] != "Unavailable"),
            ("Physical / Logical Cores", f"{cpu_info['physical_cores']} physical / {cpu_info['logical_cores']} logical", cpu_info["logical_cores"] is not None),
            ("Live CPU Utilization", f"{cpu_info['usage_percent']}%" if cpu_info["usage_percent"] is not None else "Unavailable", cpu_info["usage_percent"] is not None),
            ("Clock Frequency", freq_str, freq.get("current_mhz") is not None),
            ("Thermal Sensor", cpu_temp_str, bool(cpu_info.get("temperature_available"))),
        ],
        accent_rgb=(41, 121, 255),
    )

    # 3. Backend Server RAM Usage
    pdf.add_section(
        "3. Backend Server Memory (RAM) Usage",
        [
            ("Total Server Physical RAM", f"{mem_info['total_gb']} GB" if mem_info["supported"] else "Unavailable", mem_info["supported"]),
            ("Server Used / Available RAM", f"{mem_info['used_gb']} GB used / {mem_info['available_gb']} GB free" if mem_info["supported"] else "Unavailable", mem_info["supported"]),
            ("Server RAM Utilization", f"{mem_info['percent_used']}%" if mem_info["supported"] else "Unavailable", mem_info["supported"]),
            ("Server Swap Usage", f"{mem_info.get('swap_used_gb')} / {mem_info.get('swap_total_gb')} GB" if mem_info["supported"] else "Unavailable", mem_info["supported"]),
        ],
        accent_rgb=(168, 85, 247),
    )

    # 4. Storage Information
    disk_rows: List[Tuple[str, str, bool]] = []
    for part in disk_info.get("partitions", []):
        if part.get("accessible"):
            disk_rows.append(
                (
                    f"Drive {part['mountpoint']} ({part.get('fstype') or 'FS'})",
                    f"{part['free_gb']} GB free / {part['total_gb']} GB ({part['percent_used']}% used)",
                    True,
                )
            )
        else:
            disk_rows.append(
                (
                    f"Drive {part['mountpoint']}",
                    f"Unavailable ({part.get('status', 'unmounted')})",
                    False,
                )
            )
    if not disk_rows:
        disk_rows.append(("Storage Partitions", "Unavailable", False))
    pdf.add_section("4. Storage Capacity & Drives", disk_rows, accent_rgb=(0, 240, 255))

    # 5. Battery Information
    if bat_info.get("supported"):
        bat_rows = [
            ("Battery Charge", f"{bat_info['percent']}%", True),
            ("Power State", f"{bat_info['status']} (AC Plugged: {bat_info['power_plugged']})", True),
            ("Remaining Time", bat_info.get("time_remaining_note") or "Unavailable", bool(bat_info.get("time_remaining_note"))),
            ("Battery Wear / Cycles", "Unavailable (Not exposed by psutil)", False),
        ]
    else:
        bat_rows = [
            ("Battery Status", f"Unavailable ({bat_info.get('reason', 'Not detected')})", False),
        ]
    pdf.add_section("5. Battery & Power", bat_rows, accent_rgb=(16, 185, 129))

    # 6. GPU Information
    gpu_rows: List[Tuple[str, str, bool]] = []
    if gpu_info.get("supported") and gpu_info.get("adapters"):
        for idx, adapter in enumerate(gpu_info["adapters"], start=1):
            gpu_rows.append((f"Adapter #{idx}", adapter["name"], True))
            gpu_rows.append((f"Adapter #{idx} Driver", adapter.get("driver_version") or "Unavailable", bool(adapter.get("driver_version"))))
            vram_val = f"{adapter['vram_mb']} MB" if adapter.get("vram_mb") else "Unavailable"
            gpu_rows.append((f"Adapter #{idx} VRAM", vram_val, bool(adapter.get("vram_mb"))))
            temp_val = (
                f"{adapter['temperature_celsius']} deg C ({adapter.get('temperature_source', 'Sensor')})"
                if adapter.get("temperature_celsius") is not None
                else f"Unavailable ({adapter.get('temperature_note', 'Not exposed')})"
            )
            gpu_rows.append((f"Adapter #{idx} Temperature", temp_val, adapter.get("temperature_celsius") is not None))
    else:
        gpu_rows.append(("GPU Identification", "Unavailable", False))
    pdf.add_section("6. Graphics (GPU)", gpu_rows, accent_rgb=(41, 121, 255))

    # 7. Display Information (Browser)
    disp = request.display or {}
    if disp:
        disp_rows = [
            ("Screen Resolution", str(disp.get("screenResolution") or "Unavailable"), bool(disp.get("screenResolution"))),
            ("Viewport Size", str(disp.get("viewportSize") or "Unavailable"), bool(disp.get("viewportSize"))),
            ("Pixel Ratio / Scaling", f"{disp.get('pixelRatio')}x" if disp.get("pixelRatio") else "Unavailable", bool(disp.get("pixelRatio"))),
            ("Color Depth / Gamut", f"{disp.get('colorDepth', '?')}-bit | {disp.get('colorGamut', 'Unknown')}", True),
            ("HDR Support", "Supported" if disp.get("hdrSupported") else "SDR / Not Reported", True),
            ("Refresh Rate (Browser rAF)", f"~{disp.get('estimatedRefreshHz')} Hz" if disp.get("estimatedRefreshHz") else "Unavailable (Not measured)", bool(disp.get("estimatedRefreshHz"))),
        ]
    else:
        disp_rows = [("Display Diagnostics", "Unavailable (Browser display payload not provided)", False)]
    pdf.add_section("7. Display Diagnostics (Browser)", disp_rows, accent_rgb=(168, 85, 247))

    # 8. Network Diagnostics
    dns_probe = net_diag.get("dns_probe") or {}
    net_rows: List[Tuple[str, str, bool]] = [
        ("Internet Reachable", "Yes" if net_diag.get("internet_reachable") else "No", bool(net_diag.get("internet_reachable"))),
        (
            f"DNS Lookup ({dns_probe.get('hostname', 'dns.google')})",
            f"{dns_probe.get('latency_ms')} ms ({dns_probe.get('resolved_ip')})" if dns_probe.get("ok") else "Failed / Offline",
            bool(dns_probe.get("ok")),
        ),
    ]
    for probe in net_diag.get("tcp_probes") or []:
        net_rows.append(
            (
                f"TCP {probe.get('label')} ({probe.get('host')}:{probe.get('port')})",
                f"{probe.get('latency_ms')} ms" if probe.get("ok") else f"Unreachable ({probe.get('error', 'error')})",
                bool(probe.get("ok")),
            )
        )
    if net_diag.get("browser_to_api_rtt_ms") is not None:
        net_rows.append(("Browser -> FastAPI RTT", f"{net_diag.get('browser_to_api_rtt_ms')} ms", True))
    pdf.add_section("8. Network Connectivity & Latency", net_rows, accent_rgb=(0, 240, 255))

    # 9. Latest CPU & RAM Benchmark Results
    bench_rows: List[Tuple[str, str, bool]] = []
    if cpu_bench:
        cpu_score = cpu_bench.get("opsPerSec") or cpu_bench.get("result_summary")
        cpu_str = f"{int(cpu_score):,} ops/s" if isinstance(cpu_score, (int, float)) else str(cpu_score)
        bench_rows.append(("Browser CPU Benchmark", f"{cpu_str} ({cpu_bench.get('status', 'Completed')})", True))
        if cpu_bench.get("fps") is not None:
            bench_rows.append(("Browser CPU Frame Pacing", f"{cpu_bench['fps']} FPS ({cpu_bench.get('durationSec', '?')}s)", True))
    else:
        bench_rows.append(("Browser CPU Benchmark", "Not Run Yet", False))

    if ram_bench:
        ram_tp = ram_bench.get("throughputMbPerSec") or ram_bench.get("result_summary")
        ram_str = f"{int(ram_tp):,} MB/s" if isinstance(ram_tp, (int, float)) else str(ram_tp)
        bench_rows.append(("Browser RAM (TypedArray)", f"{ram_str} ({ram_bench.get('status', 'Completed')})", True))
    else:
        bench_rows.append(("Browser RAM (TypedArray)", "Not Run Yet", False))

    bench_rows.append(("Native CPU / GPU / RAM Hardware Suite", "Unavailable (Browser runtime only)", False))
    pdf.add_section("9. Latest Benchmark Results", bench_rows, accent_rgb=(168, 85, 247))

    # 10. Unavailable Hardware Metrics Summary
    unavail_rows = [(m, "Unavailable", False) for m in sys_diag.get("unavailable_metrics", [])]
    if unavail_rows:
        pdf.add_section("10. Unavailable Hardware Sensors", unavail_rows, accent_rgb=(245, 158, 11))

    if request.save_snapshot:
        summary_parts = [
            f"{os_info['system']} {os_info['release']}",
            f"CPU {cpu_info['usage_percent']}%" if cpu_info["usage_percent"] is not None else "CPU N/A",
            f"RAM {mem_info['percent_used']}%" if mem_info["supported"] else "RAM N/A",
            "Net OK" if net_diag.get("internet_reachable") else "Net Offline",
        ]
        create_history_entry(
            db,
            TestHistoryCreate(
                test_name="PDF Health Report",
                category="snapshot",
                result_summary=" | ".join(summary_parts),
                status="Generated",
                details={
                    "generated_at": generated_str,
                    "system": sys_diag,
                    "network": net_diag,
                    "display": disp or None,
                    "benchmarks": {"cpu": cpu_bench, "ram": ram_bench},
                },
            ),
        )

    pdf_bytes = bytes(pdf.output())
    filename = f"laptoplab-health-report-{now_utc.strftime('%Y%m%d-%H%M%S')}.pdf"
    return pdf_bytes, filename
