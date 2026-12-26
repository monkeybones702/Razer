export type BundleCategory = 'Protocol' | 'Compositor' | 'Android Kotlin' | 'Network & Scripts' | 'Tests & Docs';

export interface BundleFile {
  path: string;
  category: BundleCategory;
  language: string;
  summary: string;
  content: string;
}

export const CORE_BUNDLE_FILES: BundleFile[] = [
  {
    path: 'protocol/razer_hid.py',
    category: 'Protocol',
    language: 'python',
    summary: '90-byte Razer HID report builder, XOR CRC verifier, and JSON PID profile resolver.',
    content: `"""
ChromaOTG-Mesh protocol core for Razer Chroma USB HID 90-byte feature reports.
Zero-dependency stdlib Python module for dry-run framing, XOR checksum
verification, and Termux/desktop unit testing.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Tuple

REPORT_SIZE = 90
RAZER_VID = 0x1532

# Standard Razer 90-byte report layout indices
IDX_STATUS = 0
IDX_TRANSACTION_ID = 1
IDX_REMAINING_PACKETS_HI = 2
IDX_REMAINING_PACKETS_LO = 3
IDX_PROTOCOL_TYPE = 4
IDX_DATA_SIZE = 5
IDX_COMMAND_CLASS = 6
IDX_COMMAND_ID = 7
IDX_ARGS_START = 8
IDX_ARGS_END = 88  # exclusive (80 argument bytes: 8..87)
IDX_CRC = 88
IDX_RESERVED = 89

# Common status values
STATUS_NEW_COMMAND = 0x00
STATUS_BUSY = 0x01
STATUS_OK = 0x02
STATUS_FAIL = 0x03
STATUS_TIMEOUT = 0x04
STATUS_NOT_SUPPORTED = 0x05

# Common command classes
CMD_CLASS_DEVICE_INFO = 0x00
CMD_CLASS_LED = 0x03
CMD_CLASS_LED_EXTENDED = 0x0F

# Common LED command IDs (class 0x0F extended matrix / standard)
CMD_SET_EFFECT = 0x02
CMD_SET_CUSTOM_FRAME = 0x03
CMD_SET_EFFECT_EXTENDED = 0x02
CMD_SET_BRIGHTNESS = 0x04

# Storage modes
VARSTORE_NOSTORE = 0x00
VARSTORE_STORE = 0x01


@dataclass(frozen=True)
class DeviceProfile:
    pid: int
    name: str
    rows: int
    cols: int
    transaction_id: int = 0xFF
    report_index: int = 0x00
    notes: str = ""


KNOWN_PROFILES: Dict[int, DeviceProfile] = {
    0x0203: DeviceProfile(0x0203, "Razer BlackWidow Chroma", rows=6, cols=22, transaction_id=0xFF),
    0x021E: DeviceProfile(0x021E, "Razer Ornata Chroma", rows=6, cols=22, transaction_id=0xFF),
    0x0221: DeviceProfile(0x0221, "Razer BlackWidow Chroma V2", rows=6, cols=22, transaction_id=0xFF),
    0x022A: DeviceProfile(0x022A, "Razer Cynosa Chroma", rows=6, cols=22, transaction_id=0xFF),
    0x024E: DeviceProfile(0x024E, "Razer BlackWidow V3", rows=6, cols=22, transaction_id=0x1F),
}


def load_profiles_json(json_path: str | Path) -> Dict[int, DeviceProfile]:
    """Load and merge external JSON device profiles onto KNOWN_PROFILES."""
    merged = dict(KNOWN_PROFILES)
    raw = json.loads(Path(json_path).read_text(encoding="utf-8"))
    if not isinstance(raw, list):
        raise ValueError("Device profiles JSON must be a list of objects")
    for entry in raw:
        pid_raw = entry["pid"]
        pid = int(pid_raw, 16) if isinstance(pid_raw, str) else int(pid_raw)
        tx_raw = entry.get("transaction_id", 0xFF)
        tx = int(tx_raw, 16) if isinstance(tx_raw, str) else int(tx_raw)
        ri_raw = entry.get("report_index", 0x00)
        ri = int(ri_raw, 16) if isinstance(ri_raw, str) else int(ri_raw)
        merged[pid] = DeviceProfile(
            pid=pid,
            name=str(entry["name"]),
            rows=int(entry["rows"]),
            cols=int(entry["cols"]),
            transaction_id=tx,
            report_index=ri,
            notes=str(entry.get("notes", "")),
        )
    return merged


def resolve_profile(
    pid: int,
    force_pid: bool = False,
    profiles: Optional[Dict[int, DeviceProfile]] = None,
    fallback_rows: int = 6,
    fallback_cols: int = 22,
    fallback_tx: int = 0xFF,
) -> DeviceProfile:
    """Look up a PID safely. Refuse unknown PIDs unless force_pid is True."""
    table = profiles if profiles is not None else KNOWN_PROFILES
    if pid in table:
        return table[pid]
    if not force_pid:
        raise ValueError(
            f"Unknown Razer PID 0x{pid:04X}. Refusing raw writes without --force-pid. "
            "Capture descriptor details with --list-usb for profile addition."
        )
    return DeviceProfile(
        pid=pid,
        name=f"Forced Unmapped Razer Device (0x{pid:04X})",
        rows=fallback_rows,
        cols=fallback_cols,
        transaction_id=fallback_tx,
        notes="Forced via --force-pid",
    )


@dataclass
class RazerReport:
    command_class: int
    command_id: int
    args: bytes = b""
    transaction_id: int = 0xFF
    status: int = STATUS_NEW_COMMAND
    remaining_packets: int = 0
    protocol_type: int = 0x00
    data_size: Optional[int] = None
    _raw: bytes = field(default=b"", init=False, repr=False)

    def to_bytes(self) -> bytes:
        if len(self.args) > (IDX_ARGS_END - IDX_ARGS_START):
            raise ValueError(f"args length {len(self.args)} exceeds max 80 bytes")
        if not (0 <= self.command_class <= 0xFF and 0 <= self.command_id <= 0xFF):
            raise ValueError("command_class and command_id must be 0..255")
        if not (0 <= self.transaction_id <= 0xFF):
            raise ValueError("transaction_id must be 0..255")

        buf = bytearray(REPORT_SIZE)
        buf[IDX_STATUS] = self.status & 0xFF
        buf[IDX_TRANSACTION_ID] = self.transaction_id & 0xFF
        buf[IDX_REMAINING_PACKETS_HI] = (self.remaining_packets >> 8) & 0xFF
        buf[IDX_REMAINING_PACKETS_LO] = self.remaining_packets & 0xFF
        buf[IDX_PROTOCOL_TYPE] = self.protocol_type & 0xFF
        size = len(self.args) if self.data_size is None else self.data_size
        buf[IDX_DATA_SIZE] = size & 0xFF
        buf[IDX_COMMAND_CLASS] = self.command_class & 0xFF
        buf[IDX_COMMAND_ID] = self.command_id & 0xFF

        buf[IDX_ARGS_START : IDX_ARGS_START + len(self.args)] = self.args
        buf[IDX_CRC] = compute_crc(buf)
        buf[IDX_RESERVED] = 0x00
        return bytes(buf)


def compute_crc(report_bytes: bytes | bytearray) -> int:
    """XOR checksum across bytes 2..87 inclusive (per OpenRazer wire layout)."""
    if len(report_bytes) < IDX_CRC:
        raise ValueError(f"report buffer too short for CRC: {len(report_bytes)}")
    crc = 0
    for b in report_bytes[IDX_REMAINING_PACKETS_HI:IDX_CRC]:
        crc ^= b
    return crc & 0xFF


def verify_crc(report_bytes: bytes | bytearray) -> bool:
    """Return True if report is exactly 90 bytes and byte 88 matches XOR(2..87)."""
    if len(report_bytes) != REPORT_SIZE:
        return False
    return report_bytes[IDX_CRC] == compute_crc(report_bytes)


def build_static_rgb_report(
    r: int,
    g: int,
    b: int,
    transaction_id: int = 0xFF,
    varstore: int = 0x01,
    led_id: int = 0x01,
) -> bytes:
    """Build an extended LED static-color report (class 0x0F, cmd 0x02)."""
    for ch_name, ch_val in (("r", r), ("g", g), ("b", b)):
        if not (0 <= ch_val <= 255):
            raise ValueError(f"{ch_name} must be 0..255, got {ch_val}")
    args = bytes([varstore & 0xFF, led_id & 0xFF, 0x01, 0x00, 0x00, 0x01, r, g, b])
    return RazerReport(
        command_class=CMD_CLASS_LED_EXTENDED,
        command_id=CMD_SET_EFFECT_EXTENDED,
        args=args,
        transaction_id=transaction_id,
    ).to_bytes()


def build_row_rgb_report(
    row_index: int,
    rgb_triplets: List[Tuple[int, int, int]],
    start_col: int = 0,
    transaction_id: int = 0xFF,
    varstore: int = 0x01,
    led_id: int = 0x01,
) -> bytes:
    """
    Build an extended matrix custom-frame row report (class 0x0F, cmd 0x03).
    Max 25 RGB triplets per 90-byte report (header 5 bytes + 3 * N <= 80).
    """
    if not rgb_triplets:
        raise ValueError("rgb_triplets cannot be empty")
    stop_col = start_col + len(rgb_triplets) - 1
    payload = bytearray([varstore & 0xFF, led_id & 0xFF, row_index & 0xFF, start_col & 0xFF, stop_col & 0xFF])
    for r, g, b in rgb_triplets:
        if not (0 <= r <= 255 and 0 <= g <= 255 and 0 <= b <= 255):
            raise ValueError(f"RGB value out of range: {(r, g, b)}")
        payload.extend((r, g, b))
    if len(payload) > 80:
        raise ValueError(f"row payload {len(payload)} bytes exceeds 80-byte argument limit")
    return RazerReport(
        command_class=CMD_CLASS_LED_EXTENDED,
        command_id=CMD_SET_CUSTOM_FRAME,
        args=bytes(payload),
        transaction_id=transaction_id,
    ).to_bytes()


def format_hex_dump(report_bytes: bytes, bytes_per_line: int = 16) -> str:
    """Format a 90-byte report as a clean offset hex dump."""
    lines: List[str] = []
    for offset in range(0, len(report_bytes), bytes_per_line):
        chunk = report_bytes[offset : offset + bytes_per_line]
        hex_part = " ".join(f"{b:02X}" for b in chunk)
        lines.append(f"{offset:02X}: {hex_part}")
    return "\\n".join(lines)


if __name__ == "__main__":
    sample = build_static_rgb_report(0, 255, 128, transaction_id=0xFF)
    print(f"Length: {len(sample)} bytes | CRC valid: {verify_crc(sample)} | CRC byte: 0x{sample[IDX_CRC]:02X}")
    print(format_hex_dump(sample))
`,
  },
  {
    path: 'protocol/RazerHidCodec.kt',
    category: 'Android Kotlin',
    language: 'kotlin',
    summary: 'Pure Kotlin 90-byte report codec with fixed newline literal and row RGB builder.',
    content: `package com.chromaotg.mesh.protocol

/**
 * ChromaOTG-Mesh protocol core (Kotlin) for Razer Chroma USB HID 90-byte reports.
 * Pure Kotlin (no Android framework dependencies) so it can be unit-tested on JVM
 * and reused directly inside Android UsbDeviceConnection transport layers.
 */
object RazerHidCodec {
    const val REPORT_SIZE: Int = 90
    const val RAZER_VID: Int = 0x1532

    const val IDX_STATUS: Int = 0
    const val IDX_TRANSACTION_ID: Int = 1
    const val IDX_REMAINING_PACKETS_HI: Int = 2
    const val IDX_REMAINING_PACKETS_LO: Int = 3
    const val IDX_PROTOCOL_TYPE: Int = 4
    const val IDX_DATA_SIZE: Int = 5
    const val IDX_COMMAND_CLASS: Int = 6
    const val IDX_COMMAND_ID: Int = 7
    const val IDX_ARGS_START: Int = 8
    const val IDX_ARGS_END: Int = 88
    const val IDX_CRC: Int = 88
    const val IDX_RESERVED: Int = 89

    const val STATUS_NEW_COMMAND: Int = 0x00
    const val CMD_CLASS_LED_EXTENDED: Int = 0x0F
    const val CMD_SET_EFFECT_EXTENDED: Int = 0x02
    const val CMD_SET_CUSTOM_FRAME: Int = 0x03

    const val VARSTORE_NOSTORE: Int = 0x00
    const val VARSTORE_STORE: Int = 0x01

    data class DeviceProfile(
        val pid: Int,
        val name: String,
        val rows: Int,
        val cols: Int,
        val transactionId: Int = 0xFF,
        val reportIndex: Int = 0x00
    )

    data class Rgb(val r: Int, val g: Int, val b: Int) {
        init {
            require(r in 0..255 && g in 0..255 && b in 0..255) {
                "RGB values must be 0..255, got ($r, $g, $b)"
            }
        }
    }

    val KNOWN_PROFILES: Map<Int, DeviceProfile> = mapOf(
        0x0203 to DeviceProfile(0x0203, "Razer BlackWidow Chroma", 6, 22, 0xFF),
        0x021E to DeviceProfile(0x021E, "Razer Ornata Chroma", 6, 22, 0xFF),
        0x0221 to DeviceProfile(0x0221, "Razer BlackWidow Chroma V2", 6, 22, 0xFF),
        0x022A to DeviceProfile(0x022A, "Razer Cynosa Chroma", 6, 22, 0xFF),
        0x024E to DeviceProfile(0x024E, "Razer BlackWidow V3", 6, 22, 0x1F)
    )

    fun resolveProfile(pid: Int, forcePid: Boolean = false): DeviceProfile {
        KNOWN_PROFILES[pid]?.let { return it }
        require(forcePid) {
            "Unknown Razer PID 0x%04X. Refusing raw writes without forcePid=true.".format(pid)
        }
        return DeviceProfile(
            pid = pid,
            name = "Forced Unmapped Razer Device (0x%04X)".format(pid),
            rows = 6,
            cols = 22,
            transactionId = 0xFF
        )
    }

    fun computeCrc(report: ByteArray): Byte {
        require(report.size >= IDX_CRC) { "Report buffer too short for CRC: \${report.size}" }
        var crc = 0
        for (i in IDX_REMAINING_PACKETS_HI until IDX_CRC) {
            crc = crc xor (report[i].toInt() and 0xFF)
        }
        return (crc and 0xFF).toByte()
    }

    fun verifyCrc(report: ByteArray): Boolean {
        if (report.size != REPORT_SIZE) return false
        return report[IDX_CRC] == computeCrc(report)
    }

    fun buildReport(
        commandClass: Int,
        commandId: Int,
        args: ByteArray = ByteArray(0),
        transactionId: Int = 0xFF,
        status: Int = STATUS_NEW_COMMAND,
        remainingPackets: Int = 0,
        protocolType: Int = 0x00,
        dataSize: Int? = null
    ): ByteArray {
        require(args.size <= (IDX_ARGS_END - IDX_ARGS_START)) {
            "args length \${args.size} exceeds max 80 bytes"
        }
        val buf = ByteArray(REPORT_SIZE)
        buf[IDX_STATUS] = (status and 0xFF).toByte()
        buf[IDX_TRANSACTION_ID] = (transactionId and 0xFF).toByte()
        buf[IDX_REMAINING_PACKETS_HI] = ((remainingPackets shr 8) and 0xFF).toByte()
        buf[IDX_REMAINING_PACKETS_LO] = (remainingPackets and 0xFF).toByte()
        buf[IDX_PROTOCOL_TYPE] = (protocolType and 0xFF).toByte()
        buf[IDX_DATA_SIZE] = ((dataSize ?: args.size) and 0xFF).toByte()
        buf[IDX_COMMAND_CLASS] = (commandClass and 0xFF).toByte()
        buf[IDX_COMMAND_ID] = (commandId and 0xFF).toByte()
        args.copyInto(buf, destinationOffset = IDX_ARGS_START)
        buf[IDX_CRC] = computeCrc(buf)
        buf[IDX_RESERVED] = 0x00
        return buf
    }

    fun buildStaticRgbReport(
        r: Int,
        g: Int,
        b: Int,
        transactionId: Int = 0xFF,
        varstore: Int = VARSTORE_STORE,
        ledId: Int = 0x01
    ): ByteArray {
        require(r in 0..255 && g in 0..255 && b in 0..255) {
            "RGB values must be 0..255"
        }
        val args = byteArrayOf(
            (varstore and 0xFF).toByte(),
            (ledId and 0xFF).toByte(),
            0x01, 0x00, 0x00, 0x01,
            (r and 0xFF).toByte(),
            (g and 0xFF).toByte(),
            (b and 0xFF).toByte()
        )
        return buildReport(
            commandClass = CMD_CLASS_LED_EXTENDED,
            commandId = CMD_SET_EFFECT_EXTENDED,
            args = args,
            transactionId = transactionId
        )
    }

    fun buildRowRgbReport(
        rowIndex: Int,
        rgbTriplets: List<Rgb>,
        startCol: Int = 0,
        transactionId: Int = 0xFF,
        varstore: Int = VARSTORE_NOSTORE,
        ledId: Int = 0x01
    ): ByteArray {
        require(rgbTriplets.isNotEmpty()) { "rgbTriplets cannot be empty" }
        val payloadSize = 5 + (rgbTriplets.size * 3)
        require(payloadSize <= (IDX_ARGS_END - IDX_ARGS_START)) {
            "row payload $payloadSize bytes exceeds 80-byte argument limit"
        }
        val stopCol = startCol + rgbTriplets.size - 1
        val args = ByteArray(payloadSize)
        args[0] = (varstore and 0xFF).toByte()
        args[1] = (ledId and 0xFF).toByte()
        args[2] = (rowIndex and 0xFF).toByte()
        args[3] = (startCol and 0xFF).toByte()
        args[4] = (stopCol and 0xFF).toByte()
        var idx = 5
        for (c in rgbTriplets) {
            args[idx++] = c.r.toByte()
            args[idx++] = c.g.toByte()
            args[idx++] = c.b.toByte()
        }
        return buildReport(
            commandClass = CMD_CLASS_LED_EXTENDED,
            commandId = CMD_SET_CUSTOM_FRAME,
            args = args,
            transactionId = transactionId
        )
    }

    fun formatHexDump(report: ByteArray, bytesPerLine: Int = 16): String {
        val sb = StringBuilder()
        var offset = 0
        while (offset < report.size) {
            val end = minOf(offset + bytesPerLine, report.size)
            sb.append(String.format("%02X: ", offset))
            for (i in offset until end) {
                if (i > offset) sb.append(' ')
                sb.append(String.format("%02X", report[i].toInt() and 0xFF))
            }
            if (end < report.size) sb.append('\\n')
            offset = end
        }
        return sb.toString()
    }
}
`,
  },
  {
    path: 'compositor/layer_stack.py',
    category: 'Compositor',
    language: 'python',
    summary: 'Priority lighting compositor (Base, Reactive decay, Override TTL lease) in Python.',
    content: `"""
ChromaOTG-Mesh lighting layer compositor (Python stdlib).
Priority stack (lowest to highest):
  1. Base layer (static, wave, spectrum)
  2. Reactive layer (audio/beat energy, MIDI/deck alerts with TTL decay)
  3. Override layer (remote network frames with strict TTL lease expiration)
"""

from __future__ import annotations

import colorsys
import math
import threading
import time
from dataclasses import dataclass, field
from typing import Callable, List, Optional, Sequence, Tuple

from protocol.razer_hid import (
    VARSTORE_NOSTORE,
    DeviceProfile,
    build_row_rgb_report,
)

Rgb = Tuple[int, int, int]
MAX_TRIPLETS_PER_REPORT = 25  # (80 - 5) // 3


def clamp_rgb(r: int, g: int, b: int) -> Rgb:
    return (
        max(0, min(255, int(r))),
        max(0, min(255, int(g))),
        max(0, min(255, int(b))),
    )


def blend_rgb(dst: Rgb, src: Rgb, alpha: float) -> Rgb:
    a = max(0.0, min(1.0, float(alpha)))
    inv = 1.0 - a
    return (
        int(round(dst[0] * inv + src[0] * a)),
        int(round(dst[1] * inv + src[1] * a)),
        int(round(dst[2] * inv + src[2] * a)),
    )


def _hsv_to_rgb255(h: float, s: float, v: float) -> Rgb:
    r, g, b = colorsys.hsv_to_rgb(h % 1.0, max(0.0, min(1.0, s)), max(0.0, min(1.0, v)))
    return (int(round(r * 255)), int(round(g * 255)), int(round(b * 255)))


@dataclass
class BaseLayerConfig:
    mode: str = "static"  # "static" | "spectrum" | "wave"
    color: Rgb = (0, 180, 90)
    speed: float = 0.25


@dataclass
class ReactivePulse:
    color: Rgb
    intensity: float = 1.0
    rows: Optional[List[int]] = None
    cols: Optional[List[int]] = None
    created_at: float = 0.0
    expires_at: float = 0.0


@dataclass
class OverrideFrame:
    matrix: List[List[Rgb]]
    created_at: float
    expires_at: float
    source: str = "remote"


@dataclass
class LayerCompositor:
    profile: DeviceProfile
    time_fn: Callable[[], float] = time.monotonic
    base: BaseLayerConfig = field(default_factory=BaseLayerConfig)
    _reactive: List[ReactivePulse] = field(default_factory=list, init=False)
    _override: Optional[OverrideFrame] = field(default=None, init=False)
    _start_time: float = field(default=0.0, init=False)
    _lock: threading.Lock = field(default_factory=threading.Lock, init=False, repr=False)

    def __post_init__(self) -> None:
        self._start_time = self.time_fn()

    def set_base(self, mode: str, color: Rgb = (0, 180, 90), speed: float = 0.25) -> None:
        if mode not in ("static", "spectrum", "wave"):
            raise ValueError(f"Unsupported base mode: {mode}")
        with self._lock:
            self.base = BaseLayerConfig(
                mode=mode,
                color=clamp_rgb(*color),
                speed=max(0.01, float(speed)),
            )

    def push_reactive(
        self,
        color: Rgb,
        intensity: float = 1.0,
        ttl_ms: int = 250,
        rows: Optional[Sequence[int]] = None,
        cols: Optional[Sequence[int]] = None,
    ) -> None:
        if ttl_ms <= 0:
            raise ValueError("ttl_ms must be positive")
        now = self.time_fn()
        pulse = ReactivePulse(
            color=clamp_rgb(*color),
            intensity=max(0.0, min(1.0, float(intensity))),
            rows=[int(r) for r in rows] if rows is not None else None,
            cols=[int(c) for c in cols] if cols is not None else None,
            created_at=now,
            expires_at=now + (ttl_ms / 1000.0),
        )
        with self._lock:
            self._reactive = [p for p in self._reactive if p.expires_at > now]
            self._reactive.append(pulse)

    def set_override_static(
        self,
        color: Rgb,
        ttl_ms: int = 2000,
        rows: Optional[Sequence[int]] = None,
        source: str = "remote",
    ) -> None:
        c = clamp_rgb(*color)
        matrix: List[List[Rgb]] = [[(0, 0, 0) for _ in range(self.profile.cols)] for _ in range(self.profile.rows)]
        target_rows = set(range(self.profile.rows)) if rows is None else {int(r) for r in rows}
        for r_idx in target_rows:
            if 0 <= r_idx < self.profile.rows:
                matrix[r_idx] = [c for _ in range(self.profile.cols)]
        self.set_override_matrix(matrix, ttl_ms=ttl_ms, source=source)

    def set_override_matrix(
        self,
        matrix: Sequence[Sequence[Rgb]],
        ttl_ms: int = 2000,
        source: str = "remote",
    ) -> None:
        if ttl_ms <= 0:
            raise ValueError("ttl_ms must be positive")
        normalized: List[List[Rgb]] = []
        for r_idx in range(self.profile.rows):
            src_row = matrix[r_idx] if r_idx < len(matrix) else []
            out_row: List[Rgb] = []
            for c_idx in range(self.profile.cols):
                if c_idx < len(src_row):
                    out_row.append(clamp_rgb(*src_row[c_idx]))
                else:
                    out_row.append((0, 0, 0))
            normalized.append(out_row)

        now = self.time_fn()
        with self._lock:
            self._override = OverrideFrame(
                matrix=normalized,
                created_at=now,
                expires_at=now + (ttl_ms / 1000.0),
                source=source,
            )

    def clear_override(self) -> None:
        with self._lock:
            self._override = None

    def override_ttl_remaining_ms(self) -> int:
        now = self.time_fn()
        with self._lock:
            if self._override is None or self._override.expires_at <= now:
                return 0
            return int(round((self._override.expires_at - now) * 1000.0))

    def _render_base(self, now: float) -> List[List[Rgb]]:
        rows = self.profile.rows
        cols = self.profile.cols
        elapsed = max(0.0, now - self._start_time)

        if self.base.mode == "static":
            return [[self.base.color for _ in range(cols)] for _ in range(rows)]
        if self.base.mode == "spectrum":
            c = _hsv_to_rgb255(elapsed * self.base.speed, 1.0, 1.0)
            return [[c for _ in range(cols)] for _ in range(rows)]
        grid: List[List[Rgb]] = []
        for r in range(rows):
            row_cells: List[Rgb] = []
            for c in range(cols):
                phase = (c / max(1, cols)) + (r * 0.03) - (elapsed * self.base.speed)
                row_cells.append(_hsv_to_rgb255(phase, 1.0, 1.0))
            grid.append(row_cells)
        return grid

    def render_matrix(self) -> List[List[Rgb]]:
        now = self.time_fn()
        with self._lock:
            self._reactive = [p for p in self._reactive if p.expires_at > now]
            if self._override is not None and self._override.expires_at <= now:
                self._override = None

            if self._override is not None:
                return [list(row) for row in self._override.matrix]

            grid = self._render_base(now)
            for pulse in self._reactive:
                total = max(1e-6, pulse.expires_at - pulse.created_at)
                remaining = max(0.0, pulse.expires_at - now)
                decay = remaining / total
                alpha = pulse.intensity * math.sqrt(decay)
                target_rows = range(self.profile.rows) if pulse.rows is None else pulse.rows
                target_cols = range(self.profile.cols) if pulse.cols is None else pulse.cols
                for r in target_rows:
                    if 0 <= r < self.profile.rows:
                        for c in target_cols:
                            if 0 <= c < self.profile.cols:
                                grid[r][c] = blend_rgb(grid[r][c], pulse.color, alpha)
            return grid

    def render_reports(self, varstore: int = VARSTORE_NOSTORE, led_id: int = 0x01) -> List[bytes]:
        matrix = self.render_matrix()
        reports: List[bytes] = []
        for row_idx, row in enumerate(matrix):
            start_col = 0
            while start_col < len(row):
                chunk = row[start_col : start_col + MAX_TRIPLETS_PER_REPORT]
                reports.append(
                    build_row_rgb_report(
                        row_index=row_idx,
                        rgb_triplets=chunk,
                        start_col=start_col,
                        transaction_id=self.profile.transaction_id,
                        varstore=varstore,
                        led_id=led_id,
                    )
                )
                start_col += len(chunk)
        return reports
`,
  },
  {
    path: 'compositor/LayerCompositor.kt',
    category: 'Android Kotlin',
    language: 'kotlin',
    summary: 'Kotlin counterpart for priority-ordered base, reactive, and TTL override compositing.',
    content: `package com.chromaotg.mesh.compositor

import com.chromaotg.mesh.protocol.RazerHidCodec
import com.chromaotg.mesh.protocol.RazerHidCodec.DeviceProfile
import com.chromaotg.mesh.protocol.RazerHidCodec.Rgb
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * Pure Kotlin priority-ordered lighting compositor.
 * Layers: Base -> Reactive (decaying TTL) -> Override (strict TTL lease).
 */
class LayerCompositor(
    private val profile: DeviceProfile,
    private val clockMs: () -> Long = { System.currentTimeMillis() }
) {
    enum class BaseMode { STATIC, SPECTRUM, WAVE }

    data class ReactivePulse(
        val color: Rgb,
        val intensity: Double,
        val rows: Set<Int>?,
        val cols: Set<Int>?,
        val createdAtMs: Long,
        val expiresAtMs: Long
    )

    data class OverrideFrame(
        val matrix: List<List<Rgb>>,
        val expiresAtMs: Long,
        val source: String
    )

    private var baseMode: BaseMode = BaseMode.STATIC
    private var baseColor: Rgb = Rgb(0, 180, 90)
    private var baseSpeed: Double = 0.25
    private val startMs: Long = clockMs()

    private val reactivePulses = mutableListOf<ReactivePulse>()
    private var overrideFrame: OverrideFrame? = null
    private val lock = Any()

    fun setBase(mode: BaseMode, color: Rgb = Rgb(0, 180, 90), speed: Double = 0.25) {
        synchronized(lock) {
            baseMode = mode
            baseColor = color
            baseSpeed = max(0.01, speed)
        }
    }

    fun pushReactive(
        color: Rgb,
        intensity: Double = 1.0,
        ttlMs: Long = 250L,
        rows: Set<Int>? = null,
        cols: Set<Int>? = null
    ) {
        require(ttlMs > 0L) { "ttlMs must be positive" }
        val now = clockMs()
        synchronized(lock) {
            reactivePulses.removeAll { it.expiresAtMs <= now }
            reactivePulses.add(
                ReactivePulse(
                    color = color,
                    intensity = intensity.coerceIn(0.0, 1.0),
                    rows = rows,
                    cols = cols,
                    createdAtMs = now,
                    expiresAtMs = now + ttlMs
                )
            )
        }
    }

    fun setOverrideMatrix(matrix: List<List<Rgb>>, ttlMs: Long = 2000L, source: String = "remote") {
        require(ttlMs > 0L) { "ttlMs must be positive" }
        val normalized = List(profile.rows) { r ->
            val srcRow = matrix.getOrNull(r) ?: emptyList()
            List(profile.cols) { c -> srcRow.getOrElse(c) { Rgb(0, 0, 0) } }
        }
        val now = clockMs()
        synchronized(lock) {
            overrideFrame = OverrideFrame(normalized, now + ttlMs, source)
        }
    }

    fun overrideTtlRemainingMs(): Long {
        val now = clockMs()
        synchronized(lock) {
            val ov = overrideFrame ?: return 0L
            return max(0L, ov.expiresAtMs - now)
        }
    }

    fun renderMatrix(): List<List<Rgb>> {
        val now = clockMs()
        synchronized(lock) {
            reactivePulses.removeAll { it.expiresAtMs <= now }
            if ((overrideFrame?.expiresAtMs ?: 0L) <= now) {
                overrideFrame = null
            }
            overrideFrame?.let { ov ->
                return ov.matrix.map { it.toList() }
            }

            val grid = Array(profile.rows) { r ->
                Array(profile.cols) { c -> renderBaseCell(now, r, c) }
            }

            for (pulse in reactivePulses) {
                val total = max(1L, pulse.expiresAtMs - pulse.createdAtMs).toDouble()
                val rem = max(0L, pulse.expiresAtMs - now).toDouble()
                val alpha = pulse.intensity * sqrt(rem / total)
                val targetRows = pulse.rows ?: (0 until profile.rows).toSet()
                val targetCols = pulse.cols ?: (0 until profile.cols).toSet()
                for (r in targetRows) {
                    if (r in 0 until profile.rows) {
                        for (c in targetCols) {
                            if (c in 0 until profile.cols) {
                                grid[r][c] = blend(grid[r][c], pulse.color, alpha)
                            }
                        }
                    }
                }
            }
            return grid.map { it.toList() }
        }
    }

    fun renderReports(varstore: Int = RazerHidCodec.VARSTORE_NOSTORE): List<ByteArray> {
        val matrix = renderMatrix()
        val out = mutableListOf<ByteArray>()
        val maxChunk = 25
        for ((rowIdx, row) in matrix.withIndex()) {
            var startCol = 0
            while (startCol < row.size) {
                val endCol = min(startCol + maxChunk, row.size)
                out.add(
                    RazerHidCodec.buildRowRgbReport(
                        rowIndex = rowIdx,
                        rgbTriplets = row.subList(startCol, endCol),
                        startCol = startCol,
                        transactionId = profile.transactionId,
                        varstore = varstore
                    )
                )
                startCol = endCol
            }
        }
        return out
    }

    private fun renderBaseCell(nowMs: Long, row: Int, col: Int): Rgb {
        val elapsedSec = max(0L, nowMs - startMs) / 1000.0
        return when (baseMode) {
            BaseMode.STATIC -> baseColor
            BaseMode.SPECTRUM -> hsvToRgb((elapsedSec * baseSpeed) % 1.0, 1.0, 1.0)
            BaseMode.WAVE -> {
                val phase = (col.toDouble() / max(1, profile.cols)) + (row * 0.03) - (elapsedSec * baseSpeed)
                hsvToRgb(((phase % 1.0) + 1.0) % 1.0, 1.0, 1.0)
            }
        }
    }

    private fun blend(dst: Rgb, src: Rgb, alpha: Double): Rgb {
        val a = alpha.coerceIn(0.0, 1.0)
        val inv = 1.0 - a
        return Rgb(
            (dst.r * inv + src.r * a).roundToInt().coerceIn(0, 255),
            (dst.g * inv + src.g * a).roundToInt().coerceIn(0, 255),
            (dst.b * inv + src.b * a).roundToInt().coerceIn(0, 255)
        )
    }

    private fun hsvToRgb(h: Double, s: Double, v: Double): Rgb {
        val i = (h * 6.0).toInt()
        val f = h * 6.0 - i
        val p = v * (1.0 - s)
        val q = v * (1.0 - f * s)
        val t = v * (1.0 - (1.0 - f) * s)
        val (r, g, b) = when (i % 6) {
            0 -> Triple(v, t, p)
            1 -> Triple(q, v, p)
            2 -> Triple(p, v, t)
            3 -> Triple(p, q, v)
            4 -> Triple(t, p, v)
            else -> Triple(v, p, q)
        }
        return Rgb((r * 255).roundToInt(), (g * 255).roundToInt(), (b * 255).roundToInt())
    }
}
`,
  },
  {
    path: 'transport/OtgManager.kt',
    category: 'Android Kotlin',
    language: 'kotlin',
    summary: 'Android UsbManager / UsbDeviceConnection HID SET_REPORT transport with FPS cap.',
    content: `package com.chromaotg.mesh.transport

import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbInterface
import android.hardware.usb.UsbManager
import com.chromaotg.mesh.protocol.RazerHidCodec
import com.chromaotg.mesh.protocol.RazerHidCodec.DeviceProfile
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * Android USB Host / OTG manager for Razer Chroma HID feature reports.
 *
 * Termux + Shizuku rish / ADB claim-fallback notes:
 *   If Android's kernel usbhid driver retains control and claimInterface(..., force=true)
 *   still fails on SET_REPORT transfers, inspect interfaces via:
 *     rish -c "ls -la /sys/bus/hid/devices/"
 *   or run Termux diagnostics with scripts/chroma_diag.py --list-usb.
 */
class OtgManager(
    private val usbManager: UsbManager,
    private val maxFps: Int = 20,
    private val transferTimeoutMs: Int = 250
) {
    companion object {
        const val HID_REQ_TYPE_HOST_TO_DEV_IFACE = 0x21
        const val HID_REQ_SET_REPORT = 0x09
        const val HID_FEATURE_REPORT_TYPE = 0x0300
    }

    data class AttachedRazerDevice(
        val device: UsbDevice,
        val profile: DeviceProfile?,
        val hidInterfaces: List<Int>
    )

    private var activeDevice: UsbDevice? = null
    private var activeInterface: UsbInterface? = null
    private var activeConnection: UsbDeviceConnection? = null
    private var activeProfile: DeviceProfile? = null

    private val paused = AtomicBoolean(false)
    private val lastFrameNs = AtomicLong(0L)
    private val droppedFrames = AtomicLong(0L)

    fun enumerateRazerDevices(): List<AttachedRazerDevice> {
        return usbManager.deviceList.values
            .filter { it.vendorId == RazerHidCodec.RAZER_VID }
            .map { dev ->
                val hidIfaces = (0 until dev.interfaceCount)
                    .map { dev.getInterface(it) }
                    .filter { it.interfaceClass == UsbConstants.USB_CLASS_HID }
                    .map { it.id }
                AttachedRazerDevice(
                    device = dev,
                    profile = RazerHidCodec.KNOWN_PROFILES[dev.productId],
                    hidInterfaces = hidIfaces
                )
            }
    }

    fun open(device: UsbDevice, forcePid: Boolean = false): DeviceProfile {
        require(device.vendorId == RazerHidCodec.RAZER_VID) {
            "Expected Razer VID 0x1532, got 0x%04X".format(device.vendorId)
        }
        val profile = RazerHidCodec.resolveProfile(device.productId, forcePid = forcePid)
        require(usbManager.hasPermission(device)) {
            "Missing runtime USB permission for \${device.deviceName}"
        }

        val targetIface = selectControlInterface(device, profile.reportIndex)
            ?: throw IllegalStateException("No HID interface found on \${device.deviceName}")

        val conn = usbManager.openDevice(device)
            ?: throw IllegalStateException("UsbManager.openDevice returned null for \${device.deviceName}")

        if (!conn.claimInterface(targetIface, true)) {
            conn.close()
            throw IllegalStateException(
                "claimInterface(force=true) failed on iface \${targetIface.id}. " +
                    "Kernel usbhid contention may require Shizuku/rish diagnostics."
            )
        }

        close()
        activeDevice = device
        activeInterface = targetIface
        activeConnection = conn
        activeProfile = profile
        return profile
    }

    fun setThermalOrScreenPaused(isPaused: Boolean) {
        paused.set(isPaused)
    }

    fun getDroppedFrameCount(): Long = droppedFrames.get()

    fun sendReport(report: ByteArray): Boolean {
        if (paused.get()) return false
        require(RazerHidCodec.verifyCrc(report)) {
            "Refusing to send invalid or short 90-byte Razer HID report"
        }
        val conn = activeConnection ?: return false
        val iface = activeInterface ?: return false

        val minIntervalNs = 1_000_000_000L / maxFps.coerceIn(1, 60)
        val nowNs = System.nanoTime()
        if (nowNs - lastFrameNs.get() < minIntervalNs) {
            droppedFrames.incrementAndGet()
            return false
        }

        val sent = conn.controlTransfer(
            HID_REQ_TYPE_HOST_TO_DEV_IFACE,
            HID_REQ_SET_REPORT,
            HID_FEATURE_REPORT_TYPE,
            iface.id,
            report,
            report.size,
            transferTimeoutMs
        )
        if (sent < 0) {
            droppedFrames.incrementAndGet()
            return false
        }
        lastFrameNs.set(nowNs)
        return sent == RazerHidCodec.REPORT_SIZE
    }

    fun sendFrameBatch(reports: List<ByteArray>): Int {
        if (paused.get()) return 0
        val conn = activeConnection ?: return 0
        val iface = activeInterface ?: return 0

        val minIntervalNs = 1_000_000_000L / maxFps.coerceIn(1, 60)
        val nowNs = System.nanoTime()
        if (nowNs - lastFrameNs.get() < minIntervalNs) {
            droppedFrames.incrementAndGet()
            return 0
        }

        var okCount = 0
        for (report in reports) {
            require(RazerHidCodec.verifyCrc(report)) { "Invalid CRC in batch report" }
            val sent = conn.controlTransfer(
                HID_REQ_TYPE_HOST_TO_DEV_IFACE,
                HID_REQ_SET_REPORT,
                HID_FEATURE_REPORT_TYPE,
                iface.id,
                report,
                report.size,
                transferTimeoutMs
            )
            if (sent == RazerHidCodec.REPORT_SIZE) {
                okCount++
            } else {
                droppedFrames.incrementAndGet()
            }
        }
        lastFrameNs.set(nowNs)
        return okCount
    }

    fun close() {
        val conn = activeConnection
        val iface = activeInterface
        if (conn != null) {
            if (iface != null) {
                runCatching { conn.releaseInterface(iface) }
            }
            runCatching { conn.close() }
        }
        activeDevice = null
        activeInterface = null
        activeConnection = null
        activeProfile = null
    }

    private fun selectControlInterface(device: UsbDevice, preferredIndex: Int): UsbInterface? {
        val all = (0 until device.interfaceCount).map { device.getInterface(it) }
        return all.firstOrNull { it.id == preferredIndex && it.interfaceClass == UsbConstants.USB_CLASS_HID }
            ?: all.firstOrNull { it.interfaceClass == UsbConstants.USB_CLASS_HID }
    }
}
`,
  },
  {
    path: 'profiles/devices.json',
    category: 'Protocol',
    language: 'json',
    summary: 'Starter USB PID device table for Razer Chroma keyboards.',
    content: JSON.stringify(
      [
        {
          pid: '0x0203',
          name: 'Razer BlackWidow Chroma',
          rows: 6,
          cols: 22,
          transaction_id: '0xFF',
          report_index: '0x00',
          notes: 'First-generation mechanical Chroma board.',
        },
        {
          pid: '0x021E',
          name: 'Razer Ornata Chroma',
          rows: 6,
          cols: 22,
          transaction_id: '0xFF',
          report_index: '0x00',
          notes: 'Mecha-membrane Chroma board.',
        },
        {
          pid: '0x0221',
          name: 'Razer BlackWidow Chroma V2',
          rows: 6,
          cols: 22,
          transaction_id: '0xFF',
          report_index: '0x00',
          notes: 'V2 mechanical Chroma board.',
        },
        {
          pid: '0x022A',
          name: 'Razer Cynosa Chroma',
          rows: 6,
          cols: 22,
          transaction_id: '0xFF',
          report_index: '0x00',
          notes: 'Membrane per-key Chroma board.',
        },
        {
          pid: '0x024E',
          name: 'Razer BlackWidow V3',
          rows: 6,
          cols: 22,
          transaction_id: '0x1F',
          report_index: '0x00',
          notes: 'Uses transaction_id 0x1F; prefer varstore 0x00 for live frames.',
        },
      ],
      null,
      2,
    ),
  },
];
