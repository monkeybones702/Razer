import { AlertTriangle, Check, Copy, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  buildRowRgbReport,
  buildStaticRgbReport,
  computeCrc,
  type DeviceProfile,
  formatHexByte,
  formatHexDump,
  hexToRgb,
  IDX_COMMAND_CLASS,
  IDX_COMMAND_ID,
  IDX_CRC,
  IDX_DATA_SIZE,
  IDX_RESERVED,
  IDX_STATUS,
  IDX_TRANSACTION_ID,
  type RgbTriplet,
  VARSTORE_NOSTORE,
  VARSTORE_STORE,
  verifyCrc,
} from '../lib/razerHid';

interface HidInspectorProps {
  profile: DeviceProfile;
  matrix: RgbTriplet[][];
  inspectedRow: number;
  onRowChange: (row: number) => void;
}

function describeByteIndex(idx: number, mode: 'static' | 'row'): string {
  if (idx === IDX_STATUS) return 'Status (0x00 = New Command)';
  if (idx === IDX_TRANSACTION_ID) return 'Transaction ID (device-dependent)';
  if (idx === 2) return 'Remaining Packets (High Byte)';
  if (idx === 3) return 'Remaining Packets (Low Byte)';
  if (idx === 4) return 'Protocol Type (0x00)';
  if (idx === IDX_DATA_SIZE) return 'Payload Data Size';
  if (idx === IDX_COMMAND_CLASS) return 'Command Class (0x0F = Extended LED Matrix)';
  if (idx === IDX_COMMAND_ID) return mode === 'static' ? 'Command ID (0x02 = Static Effect)' : 'Command ID (0x03 = Custom Row Frame)';
  if (idx === IDX_CRC) return 'XOR CRC Checksum (bytes 2..87 inclusive)';
  if (idx === IDX_RESERVED) return 'Reserved (0x00)';
  const argIdx = idx - 8;
  if (mode === 'static') {
    const labels: Record<number, string> = {
      0: 'Arg 0: varstore (0x00 NOSTORE / 0x01 STORE)',
      1: 'Arg 1: led_id (0x01 backlight)',
      2: 'Arg 2: effect_id (0x01 static)',
      3: 'Arg 3: reserved (0x00)',
      4: 'Arg 4: reserved (0x00)',
      5: 'Arg 5: rgb_pair_count (0x01)',
      6: 'Arg 6: Red channel (0..255)',
      7: 'Arg 7: Green channel (0..255)',
      8: 'Arg 8: Blue channel (0..255)',
    };
    return labels[argIdx] ?? `Arg ${argIdx}: Padding (0x00)`;
  }
  const rowLabels: Record<number, string> = {
    0: 'Arg 0: varstore (0x00 NOSTORE / 0x01 STORE)',
    1: 'Arg 1: led_id (0x01 backlight)',
    2: 'Arg 2: row_index',
    3: 'Arg 3: start_col',
    4: 'Arg 4: stop_col',
  };
  if (rowLabels[argIdx]) return rowLabels[argIdx];
  const tripletOffset = argIdx - 5;
  const col = Math.floor(tripletOffset / 3);
  const channel = ['R', 'G', 'B'][tripletOffset % 3];
  return `Arg ${argIdx}: Col ${col} ${channel} channel`;
}

export function HidInspector({ profile, matrix, inspectedRow, onRowChange }: HidInspectorProps) {
  const [mode, setMode] = useState<'static' | 'row'>('static');
  const [colorHex, setColorHex] = useState('#00ff80');
  const [txIdHex, setTxIdHex] = useState('0xFF');
  const [varstore, setVarstore] = useState(VARSTORE_STORE);
  const [tampered, setTampered] = useState(false);
  const [selectedByte, setSelectedByte] = useState<number>(IDX_CRC);
  const [copied, setCopied] = useState(false);

  const txId = useMemo(() => {
    const parsed = parseInt(txIdHex.trim(), 16);
    if (Number.isNaN(parsed)) return profile.transactionId;
    return Math.max(0, Math.min(255, parsed));
  }, [txIdHex, profile.transactionId]);

  const rawReport = useMemo(() => {
    if (mode === 'static') {
      const [r, g, b] = hexToRgb(colorHex);
      return buildStaticRgbReport(r, g, b, txId, varstore, 0x01);
    }
    const rowTriplets = matrix[inspectedRow] ?? Array.from({ length: profile.cols }, () => [0, 0, 0] as RgbTriplet);
    return buildRowRgbReport(inspectedRow, rowTriplets, 0, txId, varstore, 0x01);
  }, [mode, colorHex, txId, varstore, matrix, inspectedRow, profile.cols]);

  const displayReport = useMemo(() => {
    const copy = new Uint8Array(rawReport);
    if (tampered) {
      copy[16] ^= 0x01;
    }
    return copy;
  }, [rawReport, tampered]);

  const crcValid = verifyCrc(displayReport);
  const expectedCrc = computeCrc(displayReport);
  const hexDump = useMemo(() => formatHexDump(displayReport, 16), [displayReport]);

  const handleCopyDump = async () => {
    try {
      await navigator.clipboard.writeText(hexDump);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-line">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-ink text-balance">
            HID Inspector
          </h1>
          <p className="mt-1 text-sm text-ink-muted max-w-2xl">
            Byte-exact 90-byte Razer Chroma feature report visualizer. Default fixture RGB(0, 255, 128) with tx 0xFF verifies CRC 0x7B.
          </p>
        </div>

        <div className="flex items-center gap-3">
          {crcValid ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-accent">
              <ShieldCheck className="w-4 h-4" />
              CRC Valid ({formatHexByte(displayReport[IDX_CRC])})
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-danger">
              <ShieldAlert className="w-4 h-4" />
              CRC Mismatch - Transfer Blocked
            </span>
          )}
        </div>
      </div>

      {/* Controls */}
      <section className="rounded-xl bg-surface border border-line p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-1.5">
              <span className="block text-xs text-ink-muted">Report Type</span>
              <div className="flex p-1 rounded-lg bg-canvas border border-line-subtle gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setMode('static');
                    setVarstore(VARSTORE_STORE);
                  }}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
                    mode === 'static' ? 'bg-surface-raised text-ink' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  Static RGB (0x02)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('row');
                    setVarstore(VARSTORE_NOSTORE);
                  }}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
                    mode === 'row' ? 'bg-surface-raised text-ink' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  Live Row Frame (0x03)
                </button>
              </div>
            </div>

            {mode === 'static' ? (
              <div className="space-y-1.5">
                <span className="block text-xs text-ink-muted">RGB Color</span>
                <div className="flex items-center gap-2 rounded-lg bg-canvas border border-line px-2.5 py-1.5">
                  <input
                    type="color"
                    value={colorHex}
                    onChange={(e) => setColorHex(e.target.value)}
                    className="w-7 h-6 rounded border border-line cursor-pointer bg-canvas"
                  />
                  <span className="font-mono text-xs text-ink tabular-nums">
                    {hexToRgb(colorHex).join(', ')}
                  </span>
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <label htmlFor="inspectRowSelect" className="block text-xs text-ink-muted">
                  Live Matrix Row
                </label>
                <select
                  id="inspectRowSelect"
                  value={inspectedRow}
                  onChange={(e) => onRowChange(Number(e.target.value))}
                  className="rounded-lg bg-canvas border border-line px-3 py-2 font-mono text-xs text-ink"
                >
                  {Array.from({ length: profile.rows }, (_, idx) => (
                    <option key={idx} value={idx}>
                      Row {idx} ({profile.cols} keys)
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="txInput" className="block text-xs text-ink-muted">
                Transaction ID
              </label>
              <input
                id="txInput"
                type="text"
                value={txIdHex}
                onChange={(e) => setTxIdHex(e.target.value)}
                className="w-24 rounded-lg bg-canvas border border-line px-3 py-2 font-mono text-xs text-ink tabular-nums"
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs text-ink-muted">Storage</span>
              <div className="flex p-1 rounded-lg bg-canvas border border-line-subtle gap-1">
                <button
                  type="button"
                  onClick={() => setVarstore(VARSTORE_NOSTORE)}
                  className={`px-2.5 py-1.5 rounded-md font-mono text-xs cursor-pointer ${
                    varstore === VARSTORE_NOSTORE ? 'bg-surface-raised text-ink' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  0x00
                </button>
                <button
                  type="button"
                  onClick={() => setVarstore(VARSTORE_STORE)}
                  className={`px-2.5 py-1.5 rounded-md font-mono text-xs cursor-pointer ${
                    varstore === VARSTORE_STORE ? 'bg-surface-raised text-ink' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  0x01
                </button>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTampered((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                tampered
                  ? 'bg-danger/15 border-danger/50 text-danger'
                  : 'bg-surface-raised border-line text-ink hover:border-ink-subtle'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              {tampered ? 'Restore Byte 16' : 'Tamper Byte 16'}
            </button>
            <button
              type="button"
              onClick={handleCopyDump}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-surface-raised border border-line text-xs font-medium text-ink hover:border-ink-subtle transition-colors whitespace-nowrap cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-accent" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy Hex'}
            </button>
          </div>
        </div>
      </section>

      {/* Interactive 90-byte Grid + Field Annotation */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <section className="xl:col-span-2 rounded-xl bg-surface border border-line p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-base font-semibold text-ink">90-Byte Feature Report Frame</h2>
            <span className="font-mono text-xs text-ink-muted tabular-nums">
              {displayReport.length} bytes · SET_REPORT (0x21 / 0x09 / 0x0300)
            </span>
          </div>

          <div className="grid grid-cols-10 sm:grid-cols-15 gap-1 font-mono text-xs">
            {Array.from(displayReport, (byteVal, idx) => {
              const isHeader = idx < 8;
              const isCrc = idx === IDX_CRC;
              const isTamperByte = tampered && idx === 16;
              const isSelected = selectedByte === idx;
              let tone = 'bg-canvas text-ink-muted border-line-subtle';
              if (isHeader) tone = 'bg-[#172130] text-ink border-line';
              if (isCrc) tone = crcValid ? 'bg-accent/15 text-accent border-accent/50 font-semibold' : 'bg-danger/20 text-danger border-danger/60 font-semibold';
              if (isTamperByte) tone = 'bg-danger/25 text-danger border-danger/70 font-semibold';
              if (isSelected) tone += ' ring-1 ring-ink';

              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setSelectedByte(idx)}
                  title={`Byte ${idx} (0x${idx.toString(16).toUpperCase().padStart(2, '0')}): ${describeByteIndex(idx, mode)}`}
                  className={`h-9 rounded border flex flex-col items-center justify-center leading-none tabular-nums cursor-pointer transition-colors hover:border-ink-subtle ${tone}`}
                >
                  <span className="text-[11px]">{byteVal.toString(16).toUpperCase().padStart(2, '0')}</span>
                  <span className="text-[8px] opacity-55 mt-0.5">{idx}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Byte Inspector & Summary */}
        <section className="rounded-xl bg-surface border border-line p-5 flex flex-col gap-4">
          <h2 className="font-display text-base font-semibold text-ink">Selected Byte</h2>

          <div className="rounded-lg bg-canvas border border-line-subtle p-4 space-y-2">
            <div className="flex items-baseline justify-between">
              <span className="font-mono text-2xl font-semibold text-ink tabular-nums">
                {formatHexByte(displayReport[selectedByte])}
              </span>
              <span className="font-mono text-xs text-ink-muted tabular-nums">
                Index {selectedByte} (0x{selectedByte.toString(16).toUpperCase().padStart(2, '0')})
              </span>
            </div>
            <p className="text-xs text-ink-muted">{describeByteIndex(selectedByte, mode)}</p>
          </div>

          <div className="space-y-2 text-xs pt-2 border-t border-line-subtle">
            <div className="flex justify-between">
              <span className="text-ink-muted">Command Class</span>
              <span className="font-mono text-ink tabular-nums">{formatHexByte(displayReport[IDX_COMMAND_CLASS])}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-ink-muted">Command ID</span>
              <span className="font-mono text-ink tabular-nums">{formatHexByte(displayReport[IDX_COMMAND_ID])}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-ink-muted">Data Size</span>
              <span className="font-mono text-ink tabular-nums">{displayReport[IDX_DATA_SIZE]} bytes</span>
            </div>
            <div className="flex justify-between">
              <span className="text-ink-muted">Stored Byte 88 (CRC)</span>
              <span className="font-mono text-ink tabular-nums">{formatHexByte(displayReport[IDX_CRC])}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-ink-muted">Computed XOR(2..87)</span>
              <span className={`font-mono tabular-nums font-medium ${crcValid ? 'text-accent' : 'text-danger'}`}>
                {formatHexByte(expectedCrc)}
              </span>
            </div>
          </div>

          <div className="pt-2 border-t border-line-subtle">
            <span className="block text-xs text-ink-muted mb-2">Dry-Run Hex Output</span>
            <pre className="rounded-lg bg-canvas border border-line-subtle p-3 font-mono text-[11px] leading-relaxed text-ink-muted overflow-x-auto">
              {hexDump}
            </pre>
          </div>
        </section>
      </div>
    </div>
  );
}
