import type { BundleFile } from './coreFiles';

export const TOOL_BUNDLE_FILES: BundleFile[] = [
  {
    path: 'scripts/export_bundle.py',
    category: 'Network & Scripts',
    language: 'python',
    summary: 'Stdlib full-tool ZIP packager with fixed Optional import and secret/cache exclusions.',
    content: `"""
ChromaOTG-Mesh full-tool ZIP exporter (Python stdlib).
Packages source, scripts, tests, and docs while excluding caches, secrets,
and build artifacts.
"""

from __future__ import annotations

import argparse
import io
import zipfile
from pathlib import Path
from typing import List, Optional, Tuple

EXCLUDED_DIRS = {
    ".git",
    ".gradle",
    ".idea",
    ".mypy_cache",
    ".pytest_cache",
    ".venv",
    "__pycache__",
    "build",
    "dist",
    "venv",
}

EXCLUDED_EXTENSIONS = {
    ".apk",
    ".aab",
    ".jks",
    ".keystore",
    ".pyc",
    ".pyo",
    ".zip",
}

EXCLUDED_FILES = {
    ".env",
    ".DS_Store",
    "local.properties",
}


def get_project_root() -> Path:
    return Path(__file__).resolve().parent.parent


def should_include(path: Path, root_dir: Path) -> bool:
    rel = path.relative_to(root_dir)
    for part in rel.parts[:-1]:
        if part in EXCLUDED_DIRS:
            return False
    name = rel.name
    if name in EXCLUDED_FILES or name.startswith(".env."):
        return False
    if path.suffix.lower() in EXCLUDED_EXTENSIONS:
        return False
    return path.is_file()


def collect_project_files(root_dir: Path) -> List[Path]:
    root = root_dir.resolve()
    files = [p for p in root.rglob("*") if should_include(p, root)]
    files.sort(key=lambda p: p.relative_to(root).as_posix())
    return files


def build_zip_bytes(
    root_dir: Optional[Path] = None,
    prefix: str = "chromaotg-mesh",
) -> Tuple[bytes, List[str]]:
    root = (root_dir or get_project_root()).resolve()
    files = collect_project_files(root)
    archived_names: List[str] = []

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path in files:
            rel_posix = file_path.relative_to(root).as_posix()
            arcname = f"{prefix}/{rel_posix}" if prefix else rel_posix
            zf.write(file_path, arcname=arcname)
            archived_names.append(arcname)

    return buf.getvalue(), archived_names


def write_zip_file(
    output_path: Path,
    root_dir: Optional[Path] = None,
    prefix: str = "chromaotg-mesh",
) -> Tuple[Path, List[str]]:
    payload, names = build_zip_bytes(root_dir=root_dir, prefix=prefix)
    out = output_path.resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(payload)
    return out, names


def main() -> int:
    parser = argparse.ArgumentParser(description="Export the entire ChromaOTG-Mesh tool as a ZIP file")
    parser.add_argument(
        "--output",
        default="dist/chromaotg-mesh-bundle.zip",
        help="Destination ZIP path (default dist/chromaotg-mesh-bundle.zip)",
    )
    parser.add_argument(
        "--root",
        default=str(get_project_root()),
        help="Project root directory to package",
    )
    args = parser.parse_args()

    out_path, names = write_zip_file(Path(args.output), root_dir=Path(args.root))
    print(f"Exported {len(names)} files -> {out_path} ({out_path.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
`,
  },
  {
    path: 'net/wire_proxy.py',
    category: 'Network & Scripts',
    language: 'python',
    summary: 'HTTP JSON Wire Proxy with Bearer auth, 3-tab Web UI, and /export/bundle.zip endpoint.',
    content: `"""
ChromaOTG-Mesh HTTP JSON Wire Proxy + Tabbed Web UI (Python stdlib).
Accepts static, matrix, and reactive layer commands over LAN or Tailscale,
serves a 3-tab control/health/export UI at GET /, and exports a full project
ZIP at GET /export/bundle.zip.
"""

from __future__ import annotations

import argparse
import base64
import hmac
import ipaddress
import json
import os
import sys
import threading
import time
from dataclasses import dataclass, field
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from compositor.layer_stack import LayerCompositor, Rgb
from protocol.razer_hid import (
    DeviceProfile,
    format_hex_dump,
    load_profiles_json,
    resolve_profile,
    verify_crc,
)
from scripts.export_bundle import build_zip_bytes, collect_project_files, get_project_root

DASHBOARD_HTML = """<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>ChromaOTG-Mesh Control</title>
  <style>
    :root {
      --bg: #0f1318; --card: #171d26; --border: #2a3444;
      --text: #e6edf5; --muted: #93a1b5; --accent: #10d876; --accent-dark: #0fb966;
    }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 20px; font-family: system-ui, sans-serif; background: var(--bg); color: var(--text); }
    .wrap { max-width: 780px; margin: 0 auto; }
    h1 { margin: 0 0 6px; font-size: 1.4rem; }
    .sub { color: var(--muted); font-size: 0.9rem; margin-bottom: 16px; }
    .auth-bar { display: flex; gap: 8px; margin-bottom: 16px; align-items: center; background: var(--card); border: 1px solid var(--border); padding: 10px; border-radius: 8px; }
    .auth-bar input { flex: 1; background: var(--bg); color: var(--text); border: 1px solid var(--border); padding: 8px 10px; border-radius: 6px; }
    .tabs { display: flex; gap: 8px; margin-bottom: 14px; }
    .tab-btn { background: var(--card); color: var(--muted); border: 1px solid var(--border); padding: 8px 14px; border-radius: 8px; cursor: pointer; font-weight: 600; }
    .tab-btn.active { background: var(--accent); color: #04190e; border-color: var(--accent); }
    .panel { display: none; background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 16px; }
    .panel.active { display: block; }
    .row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin-bottom: 12px; }
    label { font-size: 0.85rem; color: var(--muted); }
    input[type="number"], input[type="color"] { background: var(--bg); color: var(--text); border: 1px solid var(--border); padding: 6px 8px; border-radius: 6px; }
    button.primary { background: var(--accent); color: #04190e; border: 0; border-radius: 8px; padding: 10px 16px; font-weight: 700; cursor: pointer; }
    button.primary:hover { background: var(--accent-dark); }
    button.secondary { background: #232c3a; color: var(--text); border: 1px solid var(--border); border-radius: 8px; padding: 9px 14px; cursor: pointer; }
    pre { background: var(--bg); border: 1px solid var(--border); border-radius: 8px; padding: 12px; font-family: ui-monospace, monospace; font-size: 0.82rem; overflow-x: auto; max-height: 260px; overflow-y: auto; }
    .status-line { margin-top: 10px; font-size: 0.88rem; color: var(--accent); }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>ChromaOTG-Mesh</h1>
    <div class="sub">Android USB OTG Lighting Engine and Tailscale/LAN Relay</div>
    <div class="auth-bar">
      <label for="tokenInput">Bearer Token</label>
      <input id="tokenInput" type="password" placeholder="Leave blank if auth disabled" />
      <button class="secondary" onclick="saveToken()">Save</button>
    </div>
    <div class="tabs">
      <button class="tab-btn active" onclick="openTab('control', this)">Control</button>
      <button class="tab-btn" onclick="openTab('health', this)">Health</button>
      <button class="tab-btn" onclick="openTab('export', this)">Export ZIP</button>
    </div>
    <div id="tab-control" class="panel active">
      <div class="row">
        <label>Color <input id="colorPicker" type="color" value="#00ff80" /></label>
        <label>TTL (ms) <input id="ttlInput" type="number" value="2500" min="50" max="60000" /></label>
        <button class="primary" onclick="sendStatic()">Send Static Frame</button>
        <button class="secondary" onclick="sendReactive()">Trigger Reactive Pulse</button>
      </div>
      <div id="controlStatus" class="status-line"></div>
    </div>
    <div id="tab-health" class="panel">
      <div class="row"><button class="secondary" onclick="loadHealth()">Refresh Health</button></div>
      <pre id="healthOutput">Click "Refresh Health" to query /health.</pre>
    </div>
    <div id="tab-export" class="panel">
      <p style="margin-top:0; color: var(--muted); font-size: 0.9rem;">
        Package the entire ChromaOTG-Mesh tool into a single ZIP archive.
      </p>
      <div class="row">
        <button class="primary" onclick="downloadZip()">Download Full Tool (.zip)</button>
        <button class="secondary" onclick="loadManifest()">Preview Included Files</button>
      </div>
      <div id="exportStatus" class="status-line"></div>
      <pre id="manifestOutput">Click "Preview Included Files" to inspect the ZIP manifest.</pre>
    </div>
  </div>
  <script>
    const tokenEl = document.getElementById("tokenInput");
    tokenEl.value = sessionStorage.getItem("chroma_token") || "";
    function saveToken() { sessionStorage.setItem("chroma_token", tokenEl.value.trim()); }
    function authHeaders(extra = {}) {
      const t = (tokenEl.value || "").trim();
      if (t) extra["Authorization"] = "Bearer " + t;
      return extra;
    }
    function openTab(name, btn) {
      document.querySelectorAll(".panel").forEach(p => p.classList.remove("active"));
      document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
      document.getElementById("tab-" + name).classList.add("active");
      btn.classList.add("active");
      if (name === "health") loadHealth();
      if (name === "export") loadManifest();
    }
    function hexToRgb(hex) {
      const clean = hex.replace("#", "");
      return [parseInt(clean.slice(0,2),16), parseInt(clean.slice(2,4),16), parseInt(clean.slice(4,6),16)];
    }
    async function sendStatic() {
      const rgb = hexToRgb(document.getElementById("colorPicker").value);
      const ttl = parseInt(document.getElementById("ttlInput").value, 10) || 2500;
      const res = await fetch("/frame/static", { method: "POST", headers: authHeaders({"Content-Type":"application/json"}), body: JSON.stringify({rgb, ttl_ms: ttl}) });
      const data = await res.json();
      document.getElementById("controlStatus").textContent = res.ok ? "Sent static RGB " + JSON.stringify(rgb) : "Error: " + (data.error || res.status);
    }
    async function sendReactive() {
      const rgb = hexToRgb(document.getElementById("colorPicker").value);
      const res = await fetch("/layer/reactive", { method: "POST", headers: authHeaders({"Content-Type":"application/json"}), body: JSON.stringify({rgb, intensity: 1.0, ttl_ms: 350}) });
      const data = await res.json();
      document.getElementById("controlStatus").textContent = res.ok ? "Triggered reactive pulse" : "Error: " + (data.error || res.status);
    }
    async function loadHealth() {
      const res = await fetch("/health", { headers: authHeaders() });
      document.getElementById("healthOutput").textContent = JSON.stringify(await res.json(), null, 2);
    }
    async function loadManifest() {
      const res = await fetch("/export/manifest", { headers: authHeaders() });
      const data = await res.json();
      if (!res.ok) {
        document.getElementById("exportStatus").textContent = "Error " + res.status + ": " + (data.error || "Unauthorized");
        return;
      }
      document.getElementById("exportStatus").textContent = "Ready to export " + data.file_count + " files.";
      document.getElementById("manifestOutput").textContent = data.files.join("\\n");
    }
    async function downloadZip() {
      const status = document.getElementById("exportStatus");
      status.textContent = "Building ZIP bundle...";
      const res = await fetch("/export/bundle.zip", { headers: authHeaders() });
      if (!res.ok) {
        status.textContent = "Export blocked (" + res.status + "). Check Bearer token.";
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = "chromaotg-mesh-bundle.zip";
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
      status.textContent = "Downloaded chromaotg-mesh-bundle.zip (" + blob.size + " bytes).";
    }
  </script>
</body>
</html>
"""


def is_loopback_host(host: str) -> bool:
    clean = host.strip().lower()
    if clean in ("localhost", "127.0.0.1", "::1"):
        return True
    try:
        return ipaddress.ip_address(clean).is_loopback
    except ValueError:
        return False


class ReportSink:
    mode_name: str = "abstract"

    def write_reports(self, reports: List[bytes]) -> int:
        raise NotImplementedError


class DryRunSink(ReportSink):
    mode_name = "dry-run"

    def __init__(self, log_hex: bool = False) -> None:
        self.log_hex = log_hex
        self.total_reports = 0
        self.last_reports: List[bytes] = []

    def write_reports(self, reports: List[bytes]) -> int:
        for r in reports:
            if not verify_crc(r):
                raise ValueError("CRC verification failed in DryRunSink")
        self.total_reports += len(reports)
        self.last_reports = reports
        if self.log_hex and reports:
            print(format_hex_dump(reports[0]))
        return len(reports)


@dataclass
class ProxyState:
    profile: DeviceProfile
    compositor: LayerCompositor
    sink: ReportSink
    fps: int = 20
    token: Optional[str] = None
    project_root: Path = field(default_factory=get_project_root)
    frames_rendered: int = 0
    dropped_frames: int = 0
    last_error: str = ""
    paused: bool = False
    _lock: threading.Lock = field(default_factory=threading.Lock, init=False, repr=False)

    def step_once(self) -> int:
        if self.paused:
            return 0
        try:
            reports = self.compositor.render_reports()
            written = self.sink.write_reports(reports)
            with self._lock:
                self.frames_rendered += 1
            return written
        except Exception as exc:
            with self._lock:
                self.dropped_frames += 1
                self.last_error = str(exc)
            return 0

    def health_snapshot(self) -> Dict[str, Any]:
        with self._lock:
            return {
                "status": "ok",
                "pid": f"0x{self.profile.pid:04X}",
                "device_name": self.profile.name,
                "rows": self.profile.rows,
                "cols": self.profile.cols,
                "sink_mode": self.sink.mode_name,
                "target_fps": self.fps,
                "frames_rendered": self.frames_rendered,
                "dropped_frames": self.dropped_frames,
                "paused": self.paused,
                "override_ttl_remaining_ms": self.compositor.override_ttl_remaining_ms(),
                "last_error": self.last_error,
            }


def _parse_rgb_triplet(raw: Any) -> Rgb:
    if isinstance(raw, dict):
        return (int(raw["r"]), int(raw["g"]), int(raw["b"]))
    if isinstance(raw, (list, tuple)) and len(raw) == 3:
        return (int(raw[0]), int(raw[1]), int(raw[2]))
    raise ValueError(f"Invalid RGB triplet: {raw!r}")


def _validate_rgb_bounds(rgb: Rgb) -> Rgb:
    for val in rgb:
        if not (0 <= val <= 255):
            raise ValueError(f"RGB channel out of range 0..255: {rgb}")
    return rgb


def _decode_matrix_payload(payload: Dict[str, Any], rows: int, cols: int) -> List[List[Rgb]]:
    if "matrix" in payload:
        raw_matrix = payload["matrix"]
        if not isinstance(raw_matrix, list):
            raise ValueError("'matrix' must be a 2D list of [r,g,b] triplets")
        parsed: List[List[Rgb]] = []
        for row in raw_matrix:
            parsed.append([_validate_rgb_bounds(_parse_rgb_triplet(cell)) for cell in row])
        return parsed

    if "rgb_base64" in payload:
        raw_bytes = base64.b64decode(payload["rgb_base64"], validate=True)
        expected = rows * cols * 3
        if len(raw_bytes) != expected:
            raise ValueError(f"rgb_base64 decoded length {len(raw_bytes)} != expected {expected}")
        parsed = []
        idx = 0
        for _ in range(rows):
            row_cells: List[Rgb] = []
            for _ in range(cols):
                row_cells.append((raw_bytes[idx], raw_bytes[idx + 1], raw_bytes[idx + 2]))
                idx += 3
            parsed.append(row_cells)
        return parsed

    raise ValueError("Payload must include 'matrix' or 'rgb_base64'")


def make_handler(state: ProxyState) -> type[BaseHTTPRequestHandler]:
    class ChromaProxyHandler(BaseHTTPRequestHandler):
        server_version = "ChromaOTG-Mesh/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            sys.stderr.write(f"[wire-proxy] {self.address_string()} - {format % args}\\n")

        def _send_bytes(
            self,
            code: int,
            content_type: str,
            raw: bytes,
            extra_headers: Optional[Dict[str, str]] = None,
        ) -> None:
            self.send_response(code)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(raw)))
            if extra_headers:
                for k, v in extra_headers.items():
                    self.send_header(k, v)
            self.end_headers()
            self.wfile.write(raw)

        def _send_json(self, code: int, body: Dict[str, Any]) -> None:
            self._send_bytes(code, "application/json", json.dumps(body).encode("utf-8"))

        def _check_auth(self) -> bool:
            if not state.token:
                return True
            header = self.headers.get("Authorization", "")
            prefix = "Bearer "
            if not header.startswith(prefix):
                self._send_json(HTTPStatus.UNAUTHORIZED, {"error": "Missing Bearer token"})
                return False
            candidate = header[len(prefix) :].strip()
            if not hmac.compare_digest(candidate, state.token):
                self._send_json(HTTPStatus.FORBIDDEN, {"error": "Invalid Bearer token"})
                return False
            return True

        def _read_json(self) -> Dict[str, Any]:
            length_raw = self.headers.get("Content-Length", "0")
            length = int(length_raw)
            if length <= 0 or length > 256 * 1024:
                raise ValueError(f"Invalid Content-Length: {length}")
            raw = self.rfile.read(length)
            obj = json.loads(raw.decode("utf-8"))
            if not isinstance(obj, dict):
                raise ValueError("JSON body must be an object")
            return obj

        def do_GET(self) -> None:  # noqa: N802
            if self.path in ("/", "/index.html"):
                self._send_bytes(HTTPStatus.OK, "text/html; charset=utf-8", DASHBOARD_HTML.encode("utf-8"))
                return

            if not self._check_auth():
                return

            if self.path == "/health":
                self._send_json(HTTPStatus.OK, state.health_snapshot())
                return

            if self.path == "/export/manifest":
                root = state.project_root.resolve()
                files = [p.relative_to(root).as_posix() for p in collect_project_files(root)]
                self._send_json(HTTPStatus.OK, {"file_count": len(files), "files": files})
                return

            if self.path == "/export/bundle.zip":
                zip_bytes, _ = build_zip_bytes(root_dir=state.project_root)
                self._send_bytes(
                    HTTPStatus.OK,
                    "application/zip",
                    zip_bytes,
                    extra_headers={
                        "Content-Disposition": 'attachment; filename="chromaotg-mesh-bundle.zip"',
                        "Cache-Control": "no-store",
                    },
                )
                return

            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Unknown GET endpoint"})

        def do_POST(self) -> None:  # noqa: N802
            if not self._check_auth():
                return
            try:
                body = self._read_json()
                if self.path == "/frame/static":
                    rgb = _validate_rgb_bounds(_parse_rgb_triplet(body.get("rgb", body)))
                    ttl_ms = int(body.get("ttl_ms", 2000))
                    rows = body.get("rows")
                    if body.get("base", False):
                        state.compositor.set_base("static", color=rgb)
                    else:
                        state.compositor.set_override_static(rgb, ttl_ms=ttl_ms, rows=rows)
                    self._send_json(HTTPStatus.OK, {"status": "accepted", "route": "/frame/static", "rgb": list(rgb)})
                    return

                if self.path == "/frame/matrix":
                    matrix = _decode_matrix_payload(body, state.profile.rows, state.profile.cols)
                    ttl_ms = int(body.get("ttl_ms", 2000))
                    state.compositor.set_override_matrix(matrix, ttl_ms=ttl_ms)
                    self._send_json(HTTPStatus.OK, {"status": "accepted", "route": "/frame/matrix", "ttl_ms": ttl_ms})
                    return

                if self.path == "/layer/reactive":
                    rgb = _validate_rgb_bounds(_parse_rgb_triplet(body.get("rgb", (255, 64, 0))))
                    intensity = float(body.get("intensity", body.get("level", 1.0)))
                    ttl_ms = int(body.get("ttl_ms", 250))
                    rows = body.get("rows")
                    cols = body.get("cols")
                    state.compositor.push_reactive(
                        color=rgb,
                        intensity=intensity,
                        ttl_ms=ttl_ms,
                        rows=rows,
                        cols=cols,
                    )
                    self._send_json(
                        HTTPStatus.OK,
                        {"status": "accepted", "route": "/layer/reactive", "intensity": intensity, "ttl_ms": ttl_ms},
                    )
                    return

                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Unknown POST endpoint"})
            except (ValueError, KeyError, json.JSONDecodeError) as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})

    return ChromaProxyHandler


def create_server(host: str, port: int, state: ProxyState) -> ThreadingHTTPServer:
    if not is_loopback_host(host) and not state.token:
        raise ValueError(
            f"Refusing to bind non-loopback host '{host}' without an auth token. "
            "Pass --token or set CHROMA_PROXY_TOKEN."
        )
    return ThreadingHTTPServer((host, port), make_handler(state))


def run_render_loop(state: ProxyState, stop_event: threading.Event) -> None:
    interval = 1.0 / max(1, min(60, state.fps))
    while not stop_event.is_set():
        started = time.monotonic()
        state.step_once()
        elapsed = time.monotonic() - started
        wait_s = interval - elapsed
        if wait_s > 0:
            stop_event.wait(wait_s)


def build_arg_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="ChromaOTG-Mesh HTTP JSON wire proxy + Web UI")
    p.add_argument("--host", default="127.0.0.1", help="Bind IP (default 127.0.0.1)")
    p.add_argument("--port", type=int, default=8765, help="Bind port (default 8765)")
    p.add_argument("--pid", default="0x024E", help="Target Razer PID in hex (default 0x024E)")
    p.add_argument("--force-pid", action="store_true", help="Allow unmapped Razer PID")
    p.add_argument("--profiles", help="Optional JSON device profiles file")
    p.add_argument("--fps", type=int, default=20, help="Compositor tick FPS (1..60, default 20)")
    p.add_argument("--token", default=os.environ.get("CHROMA_PROXY_TOKEN", ""), help="Bearer auth token")
    p.add_argument("--log-hex", action="store_true", help="Log first row hex report on dry-run ticks")
    return p


def main(argv: Optional[List[str]] = None) -> int:
    args = build_arg_parser().parse_args(argv)
    profiles = load_profiles_json(args.profiles) if args.profiles else None
    pid = int(args.pid, 16) if isinstance(args.pid, str) else int(args.pid)
    profile = resolve_profile(pid, force_pid=args.force_pid, profiles=profiles)

    compositor = LayerCompositor(profile=profile)
    sink = DryRunSink(log_hex=args.log_hex)
    token = args.token.strip() or None
    state = ProxyState(profile=profile, compositor=compositor, sink=sink, fps=args.fps, token=token)

    server = create_server(args.host, args.port, state)
    stop_event = threading.Event()
    worker = threading.Thread(target=run_render_loop, args=(state, stop_event), daemon=True)
    worker.start()

    print(
        f"ChromaOTG-Mesh wire_proxy listening on http://{args.host}:{args.port} "
        f"(PID=0x{profile.pid:04X}, sink={sink.mode_name}, auth={'on' if token else 'off'})"
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        stop_event.set()
        server.shutdown()
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
`,
  },
  {
    path: 'scripts/send_chroma_frame.py',
    category: 'Network & Scripts',
    language: 'python',
    summary: 'Windows 8.1, Git Bash, PowerShell, and Termux stdlib urllib sender.',
    content: `"""
Minimal stdlib HTTP client for Windows 8.1 / Git Bash / PowerShell / Termux.
Sends health, static, matrix, or reactive layer payloads to wire_proxy.py.
"""

from __future__ import annotations

import argparse
import json
import os
import urllib.error
import urllib.request
from typing import Any, Dict, Optional


def send_request(
    base_url: str,
    path: str,
    payload: Optional[Dict[str, Any]] = None,
    token: Optional[str] = None,
    timeout: float = 5.0,
) -> Dict[str, Any]:
    url = base_url.rstrip("/") + path
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"

    data: Optional[bytes] = None
    method = "GET"
    if payload is not None:
        method = "POST"
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"

    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {exc.code} from {url}: {body}") from exc


def main() -> int:
    p = argparse.ArgumentParser(description="ChromaOTG-Mesh Windows 8.1 / CLI frame sender")
    p.add_argument("--url", default="http://127.0.0.1:8765", help="Proxy base URL (LAN or Tailscale)")
    p.add_argument("--token", default=os.environ.get("CHROMA_PROXY_TOKEN", ""), help="Bearer token")

    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("health", help="Query GET /health")

    sp_static = sub.add_parser("static", help="Send POST /frame/static")
    sp_static.add_argument("r", type=int)
    sp_static.add_argument("g", type=int)
    sp_static.add_argument("b", type=int)
    sp_static.add_argument("--ttl-ms", type=int, default=2000)
    sp_static.add_argument("--base", action="store_true", help="Set persistent base static color")

    sp_react = sub.add_parser("reactive", help="Send POST /layer/reactive")
    sp_react.add_argument("r", type=int)
    sp_react.add_argument("g", type=int)
    sp_react.add_argument("b", type=int)
    sp_react.add_argument("--intensity", type=float, default=1.0)
    sp_react.add_argument("--ttl-ms", type=int, default=300)
    sp_react.add_argument("--rows", help="Comma-separated row indices, e.g. 0,1")

    args = p.parse_args()
    token = args.token.strip() or None

    if args.cmd == "health":
        res = send_request(args.url, "/health", token=token)
    elif args.cmd == "static":
        res = send_request(
            args.url,
            "/frame/static",
            payload={"rgb": [args.r, args.g, args.b], "ttl_ms": args.ttl_ms, "base": args.base},
            token=token,
        )
    elif args.cmd == "reactive":
        rows = [int(x) for x in args.rows.split(",") if x.strip()] if args.rows else None
        res = send_request(
            args.url,
            "/layer/reactive",
            payload={
                "rgb": [args.r, args.g, args.b],
                "intensity": args.intensity,
                "ttl_ms": args.ttl_ms,
                "rows": rows,
            },
            token=token,
        )
    else:
        return 2

    print(json.dumps(res, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
`,
  },
  {
    path: 'scripts/chroma_diag.py',
    category: 'Network & Scripts',
    language: 'python',
    summary: 'USB enumerator, dry-run hex pattern checker, and compositor FPS benchmark CLI.',
    content: `"""
ChromaOTG-Mesh CLI & USB diagnostic harness.
Supports --list-usb, --test-pattern, --dry-run, --force-pid, and --bench-fps.
"""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from compositor.layer_stack import LayerCompositor
from protocol.razer_hid import (
    RAZER_VID,
    build_static_rgb_report,
    format_hex_dump,
    load_profiles_json,
    resolve_profile,
    verify_crc,
)


def scan_usb_devices() -> List[Dict[str, Any]]:
    devices: List[Dict[str, Any]] = []
    try:
        import usb.core  # type: ignore

        for dev in usb.core.find(find_all=True):
            ifaces: List[Dict[str, Any]] = []
            for cfg in dev:
                for intf in cfg:
                    kernel_active = False
                    try:
                        kernel_active = bool(dev.is_kernel_driver_active(intf.bInterfaceNumber))
                    except Exception:
                        kernel_active = False
                    ifaces.append(
                        {
                            "number": int(intf.bInterfaceNumber),
                            "class": int(intf.bInterfaceClass),
                            "subclass": int(intf.bInterfaceSubClass),
                            "protocol": int(intf.bInterfaceProtocol),
                            "kernel_driver_active": kernel_active,
                        }
                    )
            devices.append(
                {
                    "vid": int(dev.idVendor),
                    "pid": int(dev.idProduct),
                    "bus": int(getattr(dev, "bus", 0)),
                    "address": int(getattr(dev, "address", 0)),
                    "interfaces": ifaces,
                    "source": "pyusb",
                }
            )
        return devices
    except ImportError:
        pass

    sysfs_usb = Path("/sys/bus/usb/devices")
    if sysfs_usb.exists():
        for node in sorted(sysfs_usb.iterdir()):
            vid_file = node / "idVendor"
            pid_file = node / "idProduct"
            if vid_file.exists() and pid_file.exists():
                vid = int(vid_file.read_text().strip(), 16)
                pid = int(pid_file.read_text().strip(), 16)
                prod = (node / "product").read_text().strip() if (node / "product").exists() else ""
                devices.append(
                    {
                        "vid": vid,
                        "pid": pid,
                        "product": prod,
                        "path": str(node),
                        "interfaces": [],
                        "source": "sysfs",
                    }
                )
    return devices


def cmd_list_usb() -> int:
    devs = scan_usb_devices()
    if not devs:
        print("No USB devices enumerated (install pyusb or run on Linux/Termux with USB host access).")
        return 0
    for d in devs:
        razer_tag = " [RAZER]" if d["vid"] == RAZER_VID else ""
        print(f"VID=0x{d['vid']:04X} PID=0x{d['pid']:04X}{razer_tag} source={d['source']}")
        if d.get("product"):
            print(f"  product: {d['product']}")
        for iface in d.get("interfaces", []):
            print(
                f"  iface {iface['number']}: class=0x{iface['class']:02X} "
                f"kernel_driver_active={iface['kernel_driver_active']}"
            )
    return 0


def cmd_test_pattern(pid: int, force_pid: bool, dry_run: bool, profiles_path: Optional[str]) -> int:
    profiles = load_profiles_json(profiles_path) if profiles_path else None
    profile = resolve_profile(pid, force_pid=force_pid, profiles=profiles)
    report = build_static_rgb_report(0, 255, 128, transaction_id=profile.transaction_id)
    if not verify_crc(report):
        raise RuntimeError("Generated test pattern failed CRC verification")

    print(f"Profile: {profile.name} (PID=0x{profile.pid:04X}, tx=0x{profile.transaction_id:02X})")
    print(f"CRC valid: {verify_crc(report)} | Length: {len(report)} bytes")
    if dry_run:
        print(format_hex_dump(report))
        return 0

    try:
        import usb.core  # type: ignore

        dev = usb.core.find(idVendor=RAZER_VID, idProduct=profile.pid)
        if dev is None:
            print(f"Device 0x1532:0x{profile.pid:04X} not attached. Use --dry-run to inspect bytes.")
            return 1
        sent = dev.ctrl_transfer(0x21, 0x09, 0x0300, profile.report_index, report, 500)
        print(f"USB SET_REPORT transferred {sent} bytes.")
        return 0 if sent == 90 else 1
    except ImportError:
        print("pyusb not installed. Re-run with --dry-run or use Android OtgManager.kt.")
        return 1


def cmd_bench_fps(pid: int, force_pid: bool, frames: int, profiles_path: Optional[str]) -> int:
    profiles = load_profiles_json(profiles_path) if profiles_path else None
    profile = resolve_profile(pid, force_pid=force_pid, profiles=profiles)
    comp = LayerCompositor(profile=profile)
    comp.set_base("wave", speed=0.5)

    errors = 0
    total_reports = 0
    start = time.perf_counter()
    for _ in range(frames):
        reports = comp.render_reports()
        for r in reports:
            if not verify_crc(r):
                errors += 1
        total_reports += len(reports)
    elapsed = max(1e-9, time.perf_counter() - start)
    fps = frames / elapsed
    print(
        f"Benchmarked {frames} frames ({total_reports} reports) for {profile.name} "
        f"in {elapsed:.4f}s -> {fps:.1f} FPS | CRC errors: {errors}"
    )
    return 0 if errors == 0 else 1


def main() -> int:
    p = argparse.ArgumentParser(description="ChromaOTG-Mesh diagnostic harness")
    p.add_argument("--list-usb", action="store_true", help="List attached USB devices")
    p.add_argument("--test-pattern", action="store_true", help="Verify/send static test frame")
    p.add_argument("--bench-fps", type=int, metavar="N", help="Benchmark N compositor frames")
    p.add_argument("--pid", default="0x024E", help="Target Razer PID in hex (default 0x024E)")
    p.add_argument("--force-pid", action="store_true", help="Allow unmapped PID")
    p.add_argument("--dry-run", action="store_true", help="Do not touch USB; print hex dump")
    p.add_argument("--profiles", help="Optional JSON device profiles path")
    args = p.parse_args()

    pid = int(args.pid, 16)
    if args.list_usb:
        return cmd_list_usb()
    if args.test_pattern:
        return cmd_test_pattern(pid, args.force_pid, args.dry_run, args.profiles)
    if args.bench_fps:
        return cmd_bench_fps(pid, args.force_pid, args.bench_fps, args.profiles)

    p.print_help()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
`,
  },
  {
    path: 'ui/ExportTab.kt',
    category: 'Android Kotlin',
    language: 'kotlin',
    summary: 'Android Jetpack Compose Export ZIP tab using Storage Access Framework.',
    content: `package com.chromaotg.mesh.ui

import android.content.Context
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import java.io.BufferedInputStream
import java.io.File
import java.io.FileInputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/**
 * Android Compose "Export ZIP" tab for ChromaOTG-Mesh.
 * Uses Storage Access Framework CreateDocument so no broad storage permissions are required.
 */
@Composable
fun ExportTab(
    workspaceDir: File? = null,
    assetBundleRoot: String = "chromaotg-mesh"
) {
    val context = LocalContext.current
    var statusText by remember { mutableStateOf("Ready to export ChromaOTG-Mesh bundle.") }

    val createZipLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.CreateDocument("application/zip")
    ) { destUri: Uri? ->
        if (destUri == null) {
            statusText = "Export cancelled."
            return@rememberLauncherForActivityResult
        }
        runCatching {
            val count = writeProjectZipToUri(
                context = context,
                destUri = destUri,
                workspaceDir = workspaceDir,
                assetBundleRoot = assetBundleRoot
            )
            statusText = "Exported $count files to $destUri"
        }.onFailure { err ->
            statusText = "Export failed: \${err.message}"
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(16.dp),
        verticalArrangement = Arrangement.Top
    ) {
        Text(text = "Export ChromaOTG-Mesh Tool", style = MaterialTheme.typography.titleLarge)
        Spacer(modifier = Modifier.height(8.dp))
        Text(
            text = "Creates a single ZIP archive containing the protocol core, compositor, " +
                "OTG transport, wire proxy, scripts, tests, and README.",
            style = MaterialTheme.typography.bodyMedium
        )
        Spacer(modifier = Modifier.height(16.dp))
        Button(
            onClick = { createZipLauncher.launch("chromaotg-mesh-bundle.zip") },
            modifier = Modifier.fillMaxWidth()
        ) {
            Text("Export Full Tool (.zip)")
        }
        Spacer(modifier = Modifier.height(12.dp))
        Text(text = statusText, style = MaterialTheme.typography.bodySmall)
    }
}

private val EXCLUDED_DIRS = setOf(".git", ".gradle", "__pycache__", "build", "dist", ".venv")

fun writeProjectZipToUri(
    context: Context,
    destUri: Uri,
    workspaceDir: File? = null,
    assetBundleRoot: String = "chromaotg-mesh"
): Int {
    val outStream = context.contentResolver.openOutputStream(destUri)
        ?: error("Unable to open output stream for $destUri")

    var fileCount = 0
    ZipOutputStream(outStream).use { zos ->
        if (workspaceDir != null && workspaceDir.exists()) {
            fileCount += zipDirectory(zos, workspaceDir, workspaceDir, "chromaotg-mesh")
        } else {
            fileCount += zipAssets(zos, context, assetBundleRoot, "chromaotg-mesh")
        }
    }
    return fileCount
}

private fun zipDirectory(zos: ZipOutputStream, root: File, current: File, prefix: String): Int {
    var count = 0
    val children = current.listFiles() ?: return 0
    for (child in children.sortedBy { it.name }) {
        if (child.isDirectory) {
            if (child.name !in EXCLUDED_DIRS) {
                count += zipDirectory(zos, root, child, prefix)
            }
        } else if (!child.name.endsWith(".zip") && !child.name.endsWith(".pyc")) {
            val rel = child.relativeTo(root).invariantSeparatorsPath
            zos.putNextEntry(ZipEntry("$prefix/$rel"))
            BufferedInputStream(FileInputStream(child)).use { it.copyTo(zos) }
            zos.closeEntry()
            count++
        }
    }
    return count
}

private fun zipAssets(zos: ZipOutputStream, context: Context, assetPath: String, zipPrefix: String): Int {
    val entries = context.assets.list(assetPath) ?: return 0
    if (entries.isEmpty()) {
        zos.putNextEntry(ZipEntry(zipPrefix))
        context.assets.open(assetPath).use { it.copyTo(zos) }
        zos.closeEntry()
        return 1
    }
    var count = 0
    for (entry in entries.sorted()) {
        count += zipAssets(zos, context, "$assetPath/$entry", "$zipPrefix/$entry")
    }
    return count
}
`,
  },
  {
    path: 'tests/test_razer_hid.py',
    category: 'Tests & Docs',
    language: 'python',
    summary: 'Unit tests for 90-byte static RGB report, XOR CRC, row frames, and bounds validation.',
    content: `import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))

from protocol.razer_hid import (
    CMD_CLASS_LED_EXTENDED,
    CMD_SET_CUSTOM_FRAME,
    IDX_COMMAND_CLASS,
    IDX_COMMAND_ID,
    IDX_CRC,
    REPORT_SIZE,
    build_row_rgb_report,
    build_static_rgb_report,
    compute_crc,
    verify_crc,
)


class TestRazerHidProtocol(unittest.TestCase):
    def test_static_rgb_report_length_and_crc(self):
        rep = build_static_rgb_report(0, 255, 128, transaction_id=0xFF)
        self.assertEqual(len(rep), REPORT_SIZE)
        self.assertTrue(verify_crc(rep))
        self.assertEqual(rep[IDX_CRC], 0x7B)

    def test_crc_tamper_detection(self):
        rep = bytearray(build_static_rgb_report(0, 255, 128, transaction_id=0xFF))
        rep[16] ^= 0x01
        self.assertFalse(verify_crc(rep))

    def test_row_rgb_report_encoding(self):
        rep = build_row_rgb_report(2, [(255, 0, 0), (0, 255, 0), (0, 0, 255)], start_col=4, transaction_id=0x1F, varstore=0x00)
        self.assertEqual(len(rep), REPORT_SIZE)
        self.assertEqual(rep[IDX_COMMAND_CLASS], CMD_CLASS_LED_EXTENDED)
        self.assertEqual(rep[IDX_COMMAND_ID], CMD_SET_CUSTOM_FRAME)
        self.assertEqual(rep[8], 0x00)
        self.assertEqual(rep[10], 2)
        self.assertEqual(rep[11], 4)
        self.assertEqual(rep[12], 6)
        self.assertTrue(verify_crc(rep))

    def test_short_buffer_rejected(self):
        with self.assertRaises(ValueError):
            compute_crc(bytes(32))
        self.assertFalse(verify_crc(bytes(89)))

    def test_out_of_range_rgb_rejected(self):
        with self.assertRaises(ValueError):
            build_static_rgb_report(300, 0, 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
`,
  },
  {
    path: 'tests/test_chroma_mesh.py',
    category: 'Tests & Docs',
    language: 'python',
    summary: 'Integration tests for PID safety, compositor TTL fallback, wire proxy, and ZIP export.',
    content: `import io
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))

from compositor.layer_stack import LayerCompositor
from net.wire_proxy import DryRunSink, ProxyState, create_server
from protocol.razer_hid import (
    CMD_CLASS_LED_EXTENDED,
    CMD_SET_CUSTOM_FRAME,
    IDX_COMMAND_CLASS,
    IDX_COMMAND_ID,
    load_profiles_json,
    resolve_profile,
    verify_crc,
)
from scripts.export_bundle import build_zip_bytes
from scripts.send_chroma_frame import send_request


class FakeClock:
    def __init__(self, initial: float = 100.0) -> None:
        self.now = initial

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


class TestPidSafetyAndProfiles(unittest.TestCase):
    def test_unknown_pid_rejected_without_force(self):
        with self.assertRaises(ValueError):
            resolve_profile(0x9999, force_pid=False)

    def test_unknown_pid_allowed_with_force(self):
        prof = resolve_profile(0x9999, force_pid=True)
        self.assertEqual(prof.pid, 0x9999)
        self.assertEqual(prof.rows, 6)
        self.assertEqual(prof.cols, 22)

    def test_load_profiles_json(self):
        data = [{"pid": "0x0255", "name": "Razer Test Board", "rows": 6, "cols": 22, "transaction_id": "0x3F"}]
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as tmp:
            json.dump(data, tmp)
            tmp_path = tmp.name
        try:
            table = load_profiles_json(tmp_path)
            prof = resolve_profile(0x0255, profiles=table)
            self.assertEqual(prof.name, "Razer Test Board")
            self.assertEqual(prof.transaction_id, 0x3F)
        finally:
            os.unlink(tmp_path)


class TestLayerCompositor(unittest.TestCase):
    def test_layer_priority_and_ttl_expiration(self):
        clock = FakeClock(10.0)
        prof = resolve_profile(0x024E)
        comp = LayerCompositor(profile=prof, time_fn=clock)
        comp.set_base("static", color=(10, 20, 30))

        comp.push_reactive((210, 20, 30), intensity=1.0, ttl_ms=500, rows=[0], cols=[0])
        mat = comp.render_matrix()
        self.assertEqual(mat[0][0], (210, 20, 30))
        self.assertEqual(mat[1][0], (10, 20, 30))

        comp.set_override_static((0, 255, 0), ttl_ms=200)
        mat_ov = comp.render_matrix()
        self.assertEqual(mat_ov[0][0], (0, 255, 0))
        self.assertGreater(comp.override_ttl_remaining_ms(), 0)

        clock.advance(0.25)
        self.assertEqual(comp.override_ttl_remaining_ms(), 0)
        mat_after_ov = comp.render_matrix()
        self.assertEqual(mat_after_ov[1][0], (10, 20, 30))
        self.assertGreater(mat_after_ov[0][0][0], 10)

        clock.advance(0.30)
        mat_base = comp.render_matrix()
        self.assertEqual(mat_base[0][0], (10, 20, 30))

    def test_render_reports_produces_valid_90_byte_crc_frames(self):
        prof = resolve_profile(0x024E)
        comp = LayerCompositor(profile=prof)
        reports = comp.render_reports()
        self.assertEqual(len(reports), prof.rows)
        for rep in reports:
            self.assertTrue(verify_crc(rep))
            self.assertEqual(rep[IDX_COMMAND_CLASS], CMD_CLASS_LED_EXTENDED)
            self.assertEqual(rep[IDX_COMMAND_ID], CMD_SET_CUSTOM_FRAME)


class TestWireProxy(unittest.TestCase):
    def test_rejects_non_loopback_without_token(self):
        prof = resolve_profile(0x024E)
        state = ProxyState(profile=prof, compositor=LayerCompositor(prof), sink=DryRunSink(), token=None)
        with self.assertRaises(ValueError):
            create_server("0.0.0.0", 0, state)

    def test_http_endpoints_and_bearer_auth(self):
        prof = resolve_profile(0x024E)
        comp = LayerCompositor(prof)
        sink = DryRunSink()
        state = ProxyState(profile=prof, compositor=comp, sink=sink, token="secret-test-token")
        srv = create_server("127.0.0.1", 0, state)
        port = srv.server_address[1]
        th = threading.Thread(target=srv.serve_forever, daemon=True)
        th.start()
        base_url = f"http://127.0.0.1:{port}"
        try:
            with self.assertRaises(RuntimeError) as ctx:
                send_request(base_url, "/health")
            self.assertIn("HTTP 401", str(ctx.exception))

            health = send_request(base_url, "/health", token="secret-test-token")
            self.assertEqual(health["pid"], "0x024E")

            resp_static = send_request(
                base_url,
                "/frame/static",
                payload={"rgb": [0, 128, 255], "ttl_ms": 1500},
                token="secret-test-token",
            )
            self.assertEqual(resp_static["status"], "accepted")

            written = state.step_once()
            self.assertEqual(written, prof.rows)
            self.assertEqual(sink.total_reports, prof.rows)

            resp_react = send_request(
                base_url,
                "/layer/reactive",
                payload={"rgb": [255, 0, 64], "intensity": 0.8, "ttl_ms": 300, "rows": [0]},
                token="secret-test-token",
            )
            self.assertEqual(resp_react["status"], "accepted")
        finally:
            srv.shutdown()
            srv.server_close()


class TestKotlinCodecSanity(unittest.TestCase):
    def test_kotlin_codec_has_no_broken_newline_literal(self):
        kt_path = Path(__file__).resolve().parent.parent / "protocol" / "RazerHidCodec.kt"
        if kt_path.exists():
            text = kt_path.read_text(encoding="utf-8")
            self.assertNotIn("sb.append('\\n')", text.replace("\\\\n", ""))


class TestZipExportTab(unittest.TestCase):
    def test_build_zip_bytes_excludes_junk_and_packs_project(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "protocol").mkdir()
            (root / "protocol" / "razer_hid.py").write_text("# ok", encoding="utf-8")
            (root / "__pycache__").mkdir()
            (root / "__pycache__" / "razer_hid.cpython-311.pyc").write_bytes(b"123")
            (root / ".env").write_text("SECRET=1", encoding="utf-8")

            raw_zip, names = build_zip_bytes(root_dir=root)
            self.assertEqual(names, ["chromaotg-mesh/protocol/razer_hid.py"])
            with zipfile.ZipFile(io.BytesIO(raw_zip), "r") as zf:
                self.assertEqual(zf.namelist(), ["chromaotg-mesh/protocol/razer_hid.py"])
                self.assertEqual(zf.read("chromaotg-mesh/protocol/razer_hid.py"), b"# ok")

    def test_wire_proxy_serves_export_tab_and_authenticated_zip(self):
        prof = resolve_profile(0x024E)
        state = ProxyState(
            profile=prof,
            compositor=LayerCompositor(prof),
            sink=DryRunSink(),
            token="zip-secret",
        )
        srv = create_server("127.0.0.1", 0, state)
        port = srv.server_address[1]
        th = threading.Thread(target=srv.serve_forever, daemon=True)
        th.start()
        base_url = f"http://127.0.0.1:{port}"
        try:
            with urllib.request.urlopen(f"{base_url}/") as resp:
                html = resp.read().decode("utf-8")
                self.assertEqual(resp.status, 200)
                self.assertIn("Export ZIP", html)
                self.assertIn("/export/bundle.zip", html)

            with self.assertRaises(urllib.error.HTTPError) as ctx:
                urllib.request.urlopen(f"{base_url}/export/bundle.zip")
            self.assertEqual(ctx.exception.code, 401)

            req = urllib.request.Request(
                f"{base_url}/export/bundle.zip",
                headers={"Authorization": "Bearer zip-secret"},
            )
            with urllib.request.urlopen(req) as resp:
                self.assertEqual(resp.status, 200)
                self.assertEqual(resp.headers.get("Content-Type"), "application/zip")
                raw = resp.read()
                with zipfile.ZipFile(io.BytesIO(raw), "r") as zf:
                    self.assertTrue(len(zf.namelist()) >= 1)
                    self.assertTrue(all(n.startswith("chromaotg-mesh/") for n in zf.namelist()))
        finally:
            srv.shutdown()
            srv.server_close()


if __name__ == "__main__":
    unittest.main(verbosity=2)
`,
  },
  {
    path: 'README.md',
    category: 'Tests & Docs',
    language: 'markdown',
    summary: 'Wiring, OTG power notes, Shizuku rish fallback, Tailscale relay, and ZIP export guide.',
    content: `# ChromaOTG-Mesh

Unified Android USB OTG lighting engine and network relay for Razer Chroma keyboards (VID 0x1532).

## Project Layout
- protocol/razer_hid.py - Python 90-byte Razer HID frame builder, XOR CRC verifier, PID profile table.
- protocol/RazerHidCodec.kt - Pure Kotlin counterpart for Android and JVM.
- profiles/devices.json - Starter PID table keyed by USB product ID.
- compositor/layer_stack.py and compositor/LayerCompositor.kt - Base, reactive, and TTL-gated override compositor.
- transport/OtgManager.kt - Android UsbManager / UsbDeviceConnection HID SET_REPORT transport.
- net/wire_proxy.py - Stdlib HTTP JSON relay with bearer token auth, FPS cap, 3-tab Web UI, and /export/bundle.zip.
- ui/ExportTab.kt - Android Jetpack Compose Export ZIP tab using Storage Access Framework.
- scripts/send_chroma_frame.py - Windows 8.1 and CLI sender using Python stdlib urllib.
- scripts/chroma_diag.py - USB enumeration, dry-run hex pattern verification, and FPS benchmark.
- scripts/export_bundle.py - Full-tool ZIP packager (skips caches, build artifacts, and secrets).
- tests/test_razer_hid.py and tests/test_chroma_mesh.py - Unit and HTTP integration tests.

## USB OTG Power & Wiring Notes
- Full-brightness RGB mechanical keyboards can draw 400-500mA+ over VBUS.
- On Samsung Galaxy A16 (SM-S166V) or similar phones, prefer a powered USB OTG Y-cable or powered USB hub when driving bright white/static matrices to avoid OTG brownouts or detach loops.

## Android Kernel usbhid Claim-Fallback Notes
- OtgManager.kt uses claimInterface(iface, true) to take ownership of the HID control interface.
- If Android's kernel usbhid driver still blocks user-space control transfers on a specific device, inspect bindings via Termux + Shizuku rish or ADB:
  \`\`\`bash
  rish -c "ls -la /sys/bus/hid/devices/"
  python3 scripts/chroma_diag.py --list-usb
  \`\`\`

## Quick Verification (Termux / Linux / Windows)
1. Run unit tests:
   \`\`\`bash
   python3 tests/test_razer_hid.py
   python3 tests/test_chroma_mesh.py
   \`\`\`
2. Dry-run hex check and throughput benchmark:
   \`\`\`bash
   python3 scripts/chroma_diag.py --test-pattern --dry-run
   python3 scripts/chroma_diag.py --bench-fps 200
   \`\`\`
3. Start Wire Proxy on Android/Termux (set a token before binding to Tailscale/LAN IP):
   \`\`\`bash
   export CHROMA_PROXY_TOKEN="replace-with-strong-token"
   python3 net/wire_proxy.py --host 0.0.0.0 --port 8765 --pid 0x024E --fps 20
   \`\`\`
4. Send a test frame from Windows 8.1 (JoshyWosyPC) over Tailscale or LAN:
   \`\`\`powershell
   set CHROMA_PROXY_TOKEN=replace-with-strong-token
   python scripts\\send_chroma_frame.py --url http://<ANDROID_TAILSCALE_IP>:8765 health
   python scripts\\send_chroma_frame.py --url http://<ANDROID_TAILSCALE_IP>:8765 static 0 255 128 --ttl-ms 3000
   \`\`\`
5. Export the full tool ZIP archive:
   \`\`\`bash
   python3 scripts/export_bundle.py --output dist/chromaotg-mesh-bundle.zip
   \`\`\`
`,
  },
];
