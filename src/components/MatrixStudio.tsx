import { Pause, Play, Radio, RotateCcw, Zap } from 'lucide-react';
import { KEY_MATRIX_LABELS, ROW_NAMES } from '../lib/keyMatrixMap';
import type { BaseMode } from '../lib/layerCompositor';
import {
  type DeviceProfile,
  formatHexByte,
  formatHexPid,
  KNOWN_PROFILES,
  type RgbTriplet,
  rgbToHex,
  VARSTORE_NOSTORE,
  VARSTORE_STORE,
} from '../lib/razerHid';

interface MatrixStudioProps {
  profile: DeviceProfile;
  selectedPidInput: string;
  forcePid: boolean;
  pidError: string;
  onPidChange: (pidHex: string) => void;
  onForcePidChange: (force: boolean) => void;
  matrix: RgbTriplet[][];
  activeLayer: 'Base' | 'Reactive' | 'Override';
  overrideRemainingMs: number;
  activeReactiveCount: number;
  baseMode: BaseMode;
  baseColorHex: string;
  baseSpeed: number;
  reactiveColorHex: string;
  reactiveTtlMs: number;
  overrideColorHex: string;
  overrideTtlMs: number;
  fpsCap: number;
  paused: boolean;
  varstore: number;
  framesRendered: number;
  droppedFrames: number;
  onBaseModeChange: (mode: BaseMode) => void;
  onBaseColorChange: (hex: string) => void;
  onBaseSpeedChange: (speed: number) => void;
  onReactiveColorChange: (hex: string) => void;
  onReactiveTtlChange: (ms: number) => void;
  onOverrideColorChange: (hex: string) => void;
  onOverrideTtlChange: (ms: number) => void;
  onFpsCapChange: (fps: number) => void;
  onTogglePause: () => void;
  onVarstoreChange: (v: number) => void;
  onKeyPulse: (row: number, col: number) => void;
  onRowPulse: (row: number) => void;
  onBeatPulse: () => void;
  onSendOverride: () => void;
  onClearOverride: () => void;
  onInspectRow: (row: number) => void;
}

export function MatrixStudio({
  profile,
  selectedPidInput,
  forcePid,
  pidError,
  onPidChange,
  onForcePidChange,
  matrix,
  activeLayer,
  overrideRemainingMs,
  activeReactiveCount,
  baseMode,
  baseColorHex,
  baseSpeed,
  reactiveColorHex,
  reactiveTtlMs,
  overrideColorHex,
  overrideTtlMs,
  fpsCap,
  paused,
  varstore,
  framesRendered,
  droppedFrames,
  onBaseModeChange,
  onBaseColorChange,
  onBaseSpeedChange,
  onReactiveColorChange,
  onReactiveTtlChange,
  onOverrideColorChange,
  onOverrideTtlChange,
  onFpsCapChange,
  onTogglePause,
  onVarstoreChange,
  onKeyPulse,
  onRowPulse,
  onBeatPulse,
  onSendOverride,
  onClearOverride,
  onInspectRow,
}: MatrixStudioProps) {
  return (
    <div className="space-y-6">
      {/* Top concise intro & live readouts */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-line">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-ink text-balance">
            Matrix Studio
          </h1>
          <p className="mt-1 text-sm text-ink-muted max-w-2xl">
            Live 6x22 priority compositor driving 90-byte Razer Chroma HID row frames. Click any key or row to inject a decaying reactive pulse.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-ink-muted tabular-nums">
          <span>
            Active Layer: <strong className="text-ink font-medium">{activeLayer}</strong>
          </span>
          <span aria-hidden="true" className="text-line">·</span>
          <span>
            Override TTL: <strong className="font-mono text-ink font-medium">{overrideRemainingMs} ms</strong>
          </span>
          <span aria-hidden="true" className="text-line">·</span>
          <span>
            Reactive Pulses: <strong className="font-mono text-ink font-medium">{activeReactiveCount}</strong>
          </span>
          <span aria-hidden="true" className="text-line">·</span>
          <span>
            Frames: <strong className="font-mono text-ink font-medium">{framesRendered}</strong>
          </span>
          <span aria-hidden="true" className="text-line">·</span>
          <span>
            Dropped: <strong className="font-mono text-ink font-medium">{droppedFrames}</strong>
          </span>
        </div>
      </div>

      {/* Physical Keyboard Matrix Chassis */}
      <section className="rounded-xl bg-surface border border-line p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="text-xs text-ink-muted flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-ink font-medium">{profile.name}</span>
            <span aria-hidden="true" className="text-line">·</span>
            <span className="font-mono tabular-nums">VID 0x1532</span>
            <span aria-hidden="true" className="text-line">·</span>
            <span className="font-mono tabular-nums">PID {formatHexPid(profile.pid)}</span>
            <span aria-hidden="true" className="text-line">·</span>
            <span className="font-mono tabular-nums">tx {formatHexByte(profile.transactionId)}</span>
            <span aria-hidden="true" className="text-line">·</span>
            <span className="font-mono tabular-nums">
              {profile.rows}x{profile.cols} matrix
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onBeatPulse}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-raised border border-line text-xs font-medium text-ink hover:border-ink-subtle transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5 text-accent" />
              Beat Pulse
            </button>
            <button
              type="button"
              onClick={onTogglePause}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                paused
                  ? 'bg-warn/15 border-warn/40 text-warn'
                  : 'bg-surface-raised border-line text-ink hover:border-ink-subtle'
              }`}
            >
              {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              {paused ? 'Resume' : 'Pause'}
            </button>
          </div>
        </div>

        <div className="overflow-x-auto pb-1">
          <div className="min-w-[820px] rounded-lg bg-[#090c10] border border-line-subtle p-3 space-y-1.5">
            {Array.from({ length: profile.rows }, (_, rowIdx) => {
              const rowCells = matrix[rowIdx] ?? [];
              const labels = KEY_MATRIX_LABELS[rowIdx] ?? [];
              return (
                <div key={rowIdx} className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onRowPulse(rowIdx)}
                    title={`Pulse ${ROW_NAMES[rowIdx] ?? `Row ${rowIdx}`}`}
                    className="w-11 h-9 rounded-md border border-line-subtle bg-surface text-[11px] font-mono text-ink-muted hover:text-ink hover:border-ink-subtle transition-colors shrink-0 tabular-nums cursor-pointer"
                  >
                    R{rowIdx}
                  </button>
                  <div className="grid grid-cols-22 gap-1 flex-1">
                    {Array.from({ length: profile.cols }, (_, colIdx) => {
                      const rgb: RgbTriplet = rowCells[colIdx] ?? [0, 0, 0];
                      const hex = rgbToHex(rgb);
                      const label = labels[colIdx] ?? '';
                      const isSpacer = label === '';
                      const lum = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
                      const textClass = lum > 145 ? 'text-[#0b0f14]' : 'text-[#eef3f8]';
                      return (
                        <button
                          key={`${rowIdx}-${colIdx}`}
                          type="button"
                          onClick={() => onKeyPulse(rowIdx, colIdx)}
                          title={`R${rowIdx} C${colIdx}${label ? ` (${label})` : ''} - RGB(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`}
                          style={{
                            backgroundColor: isSpacer ? '#11161d' : hex,
                            borderColor: isSpacer ? '#1b222c' : `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.72)`,
                          }}
                          className={`h-9 rounded-[5px] border flex items-center justify-center transition-transform duration-100 active:scale-95 cursor-pointer select-none ${
                            isSpacer ? 'opacity-45 hover:opacity-80' : `${textClass} font-semibold`
                          }`}
                        >
                          <span className="text-[9px] leading-none font-mono truncate px-0.5">
                            {isSpacer ? '' : label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => onInspectRow(rowIdx)}
                    title={`Inspect 90-byte HID report for row ${rowIdx}`}
                    className="w-16 h-9 rounded-md border border-line-subtle bg-surface text-[11px] font-medium text-ink-muted hover:text-accent hover:border-accent/50 transition-colors shrink-0 whitespace-nowrap cursor-pointer"
                  >
                    Hex
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-subtle">
          <span>Click any keycap to trigger a local reactive ripple, or click Hex on any row to inspect its 90-byte SET_REPORT packet.</span>
          <span className="font-mono tabular-nums">
            {profile.rows * 90} bytes / frame · {paused ? '0' : fpsCap} FPS cap
          </span>
        </div>
      </section>

      {/* Layer Controls (single-level horizontal grid separated by hairlines) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Base Layer */}
        <section className="rounded-xl bg-surface border border-line p-5 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-ink">01. Base Layer</h2>
              <span className="text-xs text-ink-subtle">Priority Low</span>
            </div>

            <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-canvas border border-line-subtle">
              {(['wave', 'spectrum', 'static'] as BaseMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onBaseModeChange(mode)}
                  className={`py-1.5 rounded-md text-xs font-medium capitalize transition-colors cursor-pointer ${
                    baseMode === mode
                      ? 'bg-surface-raised text-ink'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>

            <div className="space-y-3 pt-1">
              <label className="flex items-center justify-between text-xs text-ink-muted">
                <span>Static Color</span>
                <span className="flex items-center gap-2">
                  <span className="font-mono text-ink tabular-nums">{baseColorHex.toUpperCase()}</span>
                  <input
                    type="color"
                    value={baseColorHex}
                    onChange={(e) => onBaseColorChange(e.target.value)}
                    className="w-8 h-7 rounded border border-line bg-canvas cursor-pointer"
                  />
                </span>
              </label>

              <label className="block space-y-1.5 text-xs text-ink-muted">
                <span className="flex items-center justify-between">
                  <span>Cycle Speed</span>
                  <span className="font-mono text-ink tabular-nums">{baseSpeed.toFixed(2)} Hz</span>
                </span>
                <input
                  type="range"
                  min="0.05"
                  max="1.2"
                  step="0.05"
                  value={baseSpeed}
                  onChange={(e) => onBaseSpeedChange(Number(e.target.value))}
                  className="w-full accent-[#10d876]"
                />
              </label>
            </div>
          </div>

          <p className="text-xs text-ink-subtle pt-3 border-t border-line-subtle">
            Runs continuously underneath reactive and remote override frames.
          </p>
        </section>

        {/* Reactive Layer */}
        <section className="rounded-xl bg-surface border border-line p-5 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-ink">02. Reactive Layer</h2>
              <span className="text-xs text-ink-subtle">Priority Mid</span>
            </div>

            <div className="space-y-3">
              <label className="flex items-center justify-between text-xs text-ink-muted">
                <span>Pulse Color</span>
                <span className="flex items-center gap-2">
                  <span className="font-mono text-ink tabular-nums">{reactiveColorHex.toUpperCase()}</span>
                  <input
                    type="color"
                    value={reactiveColorHex}
                    onChange={(e) => onReactiveColorChange(e.target.value)}
                    className="w-8 h-7 rounded border border-line bg-canvas cursor-pointer"
                  />
                </span>
              </label>

              <label className="flex items-center justify-between text-xs text-ink-muted">
                <span>Decay TTL (ms)</span>
                <input
                  type="number"
                  min={100}
                  max={5000}
                  step={50}
                  value={reactiveTtlMs}
                  onChange={(e) => onReactiveTtlChange(Math.max(100, Number(e.target.value) || 450))}
                  className="w-24 rounded-md bg-canvas border border-line px-2 py-1 text-right font-mono text-xs text-ink tabular-nums"
                />
              </label>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={onBeatPulse}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-surface-raised border border-line text-xs font-medium text-ink hover:border-ink-subtle transition-colors whitespace-nowrap cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5 text-accent" />
                Full Beat Pulse
              </button>
              <button
                type="button"
                onClick={() => onRowPulse(3)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-surface-raised border border-line text-xs font-medium text-ink hover:border-ink-subtle transition-colors whitespace-nowrap cursor-pointer"
              >
                Home Row Alert
              </button>
            </div>
          </div>

          <p className="text-xs text-ink-subtle pt-3 border-t border-line-subtle">
            Uses square-root TTL decay to blend audio, MIDI, or alert envelopes onto row masks.
          </p>
        </section>

        {/* Override Layer */}
        <section className="rounded-xl bg-surface border border-line p-5 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-ink">03. Override Lease</h2>
              <span className="text-xs text-ink-subtle">Priority High</span>
            </div>

            <div className="space-y-3">
              <label className="flex items-center justify-between text-xs text-ink-muted">
                <span>Override Color</span>
                <span className="flex items-center gap-2">
                  <span className="font-mono text-ink tabular-nums">{overrideColorHex.toUpperCase()}</span>
                  <input
                    type="color"
                    value={overrideColorHex}
                    onChange={(e) => onOverrideColorChange(e.target.value)}
                    className="w-8 h-7 rounded border border-line bg-canvas cursor-pointer"
                  />
                </span>
              </label>

              <label className="flex items-center justify-between text-xs text-ink-muted">
                <span>Lease TTL (ms)</span>
                <input
                  type="number"
                  min={200}
                  max={60000}
                  step={250}
                  value={overrideTtlMs}
                  onChange={(e) => onOverrideTtlChange(Math.max(200, Number(e.target.value) || 2500))}
                  className="w-24 rounded-md bg-canvas border border-line px-2 py-1 text-right font-mono text-xs text-ink tabular-nums"
                />
              </label>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={onSendOverride}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover transition-colors whitespace-nowrap cursor-pointer"
              >
                <Radio className="w-3.5 h-3.5" />
                Apply Override
              </button>
              <button
                type="button"
                onClick={onClearOverride}
                disabled={overrideRemainingMs === 0}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-surface-raised border border-line text-xs font-medium text-ink disabled:opacity-40 hover:border-ink-subtle transition-colors whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Clear
              </button>
            </div>
          </div>

          <p className="text-xs text-ink-subtle pt-3 border-t border-line-subtle">
            Suppresses lower layers until TTL expires so stale Tailscale/LAN streams fall back cleanly.
          </p>
        </section>
      </div>

      {/* Hardware Profile & Transport Settings Row */}
      <section className="rounded-xl bg-surface border border-line p-5">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 items-end">
          <div className="space-y-1.5">
            <label htmlFor="profileSelect" className="block text-xs text-ink-muted">
              Device Profile (VID 0x1532)
            </label>
            <select
              id="profileSelect"
              value={KNOWN_PROFILES.some((p) => formatHexPid(p.pid) === selectedPidInput.toUpperCase()) ? selectedPidInput.toUpperCase() : 'custom'}
              onChange={(e) => {
                if (e.target.value !== 'custom') onPidChange(e.target.value);
              }}
              className="w-full rounded-lg bg-canvas border border-line px-3 py-2 text-xs text-ink"
            >
              {KNOWN_PROFILES.map((p) => (
                <option key={p.pid} value={formatHexPid(p.pid)}>
                  {formatHexPid(p.pid)} - {p.name}
                </option>
              ))}
              <option value="custom">Custom / Unmapped PID</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="rawPidInput" className="block text-xs text-ink-muted">
              Target PID (hex) and Safety Gate
            </label>
            <div className="flex items-center gap-2">
              <input
                id="rawPidInput"
                type="text"
                value={selectedPidInput}
                onChange={(e) => onPidChange(e.target.value)}
                placeholder="0x024E"
                className="w-28 rounded-lg bg-canvas border border-line px-3 py-2 font-mono text-xs text-ink tabular-nums"
              />
              <label className="inline-flex items-center gap-2 text-xs text-ink-muted cursor-pointer select-none whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={forcePid}
                  onChange={(e) => onForcePidChange(e.target.checked)}
                  className="accent-[#10d876]"
                />
                --force-pid
              </label>
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs text-ink-muted">FPS Cap (OtgManager rate limit)</span>
            <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-canvas border border-line-subtle">
              {[15, 20, 30].map((fps) => (
                <button
                  key={fps}
                  type="button"
                  onClick={() => onFpsCapChange(fps)}
                  className={`py-1 rounded text-xs font-mono tabular-nums cursor-pointer ${
                    fpsCap === fps ? 'bg-surface-raised text-ink' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {fps} FPS
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs text-ink-muted">Flash Wear Mode (varstore)</span>
            <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-canvas border border-line-subtle">
              <button
                type="button"
                onClick={() => onVarstoreChange(VARSTORE_NOSTORE)}
                className={`py-1 rounded text-xs font-mono cursor-pointer ${
                  varstore === VARSTORE_NOSTORE ? 'bg-surface-raised text-ink' : 'text-ink-muted hover:text-ink'
                }`}
              >
                0x00 Live
              </button>
              <button
                type="button"
                onClick={() => onVarstoreChange(VARSTORE_STORE)}
                className={`py-1 rounded text-xs font-mono cursor-pointer ${
                  varstore === VARSTORE_STORE ? 'bg-surface-raised text-ink' : 'text-ink-muted hover:text-ink'
                }`}
              >
                0x01 Store
              </button>
            </div>
          </div>
        </div>

        {pidError && (
          <p className="mt-3 text-xs text-danger font-medium">
            {pidError}
          </p>
        )}
      </section>
    </div>
  );
}
