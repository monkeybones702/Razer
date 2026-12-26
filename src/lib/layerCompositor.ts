/**
 * Priority-ordered RGB matrix compositor (Base -> Reactive -> Override with TTL).
 * Mirrors compositor/layer_stack.py and compositor/LayerCompositor.kt.
 */

import { buildRowRgbReport, type DeviceProfile, type RgbTriplet, VARSTORE_NOSTORE } from './razerHid';

export type BaseMode = 'static' | 'spectrum' | 'wave';

export interface BaseLayerConfig {
  mode: BaseMode;
  color: RgbTriplet;
  speed: number;
}

export interface ReactivePulse {
  color: RgbTriplet;
  intensity: number;
  rows: number[] | null;
  cols: number[] | null;
  createdAtMs: number;
  expiresAtMs: number;
}

export interface OverrideFrame {
  matrix: RgbTriplet[][];
  createdAtMs: number;
  expiresAtMs: number;
  source: string;
}

const MAX_TRIPLETS_PER_REPORT = 25;

export function clampRgb(r: number, g: number, b: number): RgbTriplet {
  return [
    Math.max(0, Math.min(255, Math.round(r))),
    Math.max(0, Math.min(255, Math.round(g))),
    Math.max(0, Math.min(255, Math.round(b))),
  ];
}

export function blendRgb(dst: RgbTriplet, src: RgbTriplet, alpha: number): RgbTriplet {
  const a = Math.max(0, Math.min(1, alpha));
  const inv = 1 - a;
  return [
    Math.round(dst[0] * inv + src[0] * a),
    Math.round(dst[1] * inv + src[1] * a),
    Math.round(dst[2] * inv + src[2] * a),
  ];
}

function hsvToRgb(h: number, s: number, v: number): RgbTriplet {
  const hn = ((h % 1) + 1) % 1;
  const i = Math.floor(hn * 6);
  const f = hn * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  let r = v;
  let g = t;
  let b = p;
  switch (i % 6) {
    case 0:
      r = v;
      g = t;
      b = p;
      break;
    case 1:
      r = q;
      g = v;
      b = p;
      break;
    case 2:
      r = p;
      g = v;
      b = t;
      break;
    case 3:
      r = p;
      g = q;
      b = v;
      break;
    case 4:
      r = t;
      g = p;
      b = v;
      break;
    default:
      r = v;
      g = p;
      b = q;
      break;
  }
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

export class LayerCompositor {
  public profile: DeviceProfile;
  public base: BaseLayerConfig;
  private reactive: ReactivePulse[] = [];
  private overrideFrame: OverrideFrame | null = null;
  private readonly startMs: number;
  private readonly clockMs: () => number;

  constructor(profile: DeviceProfile, clockMs: () => number = () => performance.now()) {
    this.profile = profile;
    this.clockMs = clockMs;
    this.startMs = clockMs();
    this.base = {
      mode: 'wave',
      color: [0, 210, 118],
      speed: 0.22,
    };
  }

  public setProfile(profile: DeviceProfile): void {
    this.profile = profile;
  }

  public setBase(mode: BaseMode, color: RgbTriplet = [0, 210, 118], speed = 0.22): void {
    this.base = {
      mode,
      color: clampRgb(color[0], color[1], color[2]),
      speed: Math.max(0.02, speed),
    };
  }

  public pushReactive(options: {
    color: RgbTriplet;
    intensity?: number;
    ttlMs?: number;
    rows?: number[] | null;
    cols?: number[] | null;
  }): void {
    const ttlMs = options.ttlMs ?? 450;
    if (ttlMs <= 0) {
      throw new Error('ttlMs must be positive');
    }
    const now = this.clockMs();
    this.reactive = this.reactive.filter((p) => p.expiresAtMs > now);
    this.reactive.push({
      color: clampRgb(options.color[0], options.color[1], options.color[2]),
      intensity: Math.max(0, Math.min(1, options.intensity ?? 1)),
      rows: options.rows ?? null,
      cols: options.cols ?? null,
      createdAtMs: now,
      expiresAtMs: now + ttlMs,
    });
  }

  public setOverrideStatic(color: RgbTriplet, ttlMs = 2500, rows: number[] | null = null, source = 'remote'): void {
    const c = clampRgb(color[0], color[1], color[2]);
    const rowSet = rows ? new Set(rows) : null;
    const matrix: RgbTriplet[][] = [];
    for (let r = 0; r < this.profile.rows; r += 1) {
      const fill = rowSet === null || rowSet.has(r) ? c : ([0, 0, 0] as RgbTriplet);
      const row: RgbTriplet[] = [];
      for (let col = 0; col < this.profile.cols; col += 1) {
        row.push([fill[0], fill[1], fill[2]]);
      }
      matrix.push(row);
    }
    this.setOverrideMatrix(matrix, ttlMs, source);
  }

  public setOverrideMatrix(matrix: RgbTriplet[][], ttlMs = 2500, source = 'remote'): void {
    if (ttlMs <= 0) {
      throw new Error('ttlMs must be positive');
    }
    const normalized: RgbTriplet[][] = [];
    for (let r = 0; r < this.profile.rows; r += 1) {
      const srcRow = matrix[r] ?? [];
      const row: RgbTriplet[] = [];
      for (let c = 0; c < this.profile.cols; c += 1) {
        const cell = srcRow[c];
        row.push(cell ? clampRgb(cell[0], cell[1], cell[2]) : [0, 0, 0]);
      }
      normalized.push(row);
    }
    const now = this.clockMs();
    this.overrideFrame = {
      matrix: normalized,
      createdAtMs: now,
      expiresAtMs: now + ttlMs,
      source,
    };
  }

  public clearOverride(): void {
    this.overrideFrame = null;
  }

  public getActiveReactiveCount(): number {
    const now = this.clockMs();
    this.reactive = this.reactive.filter((p) => p.expiresAtMs > now);
    return this.reactive.length;
  }

  public getOverrideTtlRemainingMs(): number {
    const now = this.clockMs();
    if (!this.overrideFrame || this.overrideFrame.expiresAtMs <= now) {
      this.overrideFrame = null;
      return 0;
    }
    return Math.round(this.overrideFrame.expiresAtMs - now);
  }

  public getActiveLayerName(): 'Override' | 'Reactive' | 'Base' {
    if (this.getOverrideTtlRemainingMs() > 0) return 'Override';
    if (this.getActiveReactiveCount() > 0) return 'Reactive';
    return 'Base';
  }

  private renderBase(nowMs: number): RgbTriplet[][] {
    const { rows, cols } = this.profile;
    const elapsedSec = Math.max(0, nowMs - this.startMs) / 1000;
    const grid: RgbTriplet[][] = [];

    if (this.base.mode === 'static') {
      for (let r = 0; r < rows; r += 1) {
        const row: RgbTriplet[] = [];
        for (let c = 0; c < cols; c += 1) {
          row.push([this.base.color[0], this.base.color[1], this.base.color[2]]);
        }
        grid.push(row);
      }
      return grid;
    }

    if (this.base.mode === 'spectrum') {
      const col = hsvToRgb(elapsedSec * this.base.speed, 1, 1);
      for (let r = 0; r < rows; r += 1) {
        const row: RgbTriplet[] = [];
        for (let c = 0; c < cols; c += 1) {
          row.push([col[0], col[1], col[2]]);
        }
        grid.push(row);
      }
      return grid;
    }

    for (let r = 0; r < rows; r += 1) {
      const row: RgbTriplet[] = [];
      for (let c = 0; c < cols; c += 1) {
        const phase = c / Math.max(1, cols) + r * 0.035 - elapsedSec * this.base.speed;
        row.push(hsvToRgb(phase, 1, 1));
      }
      grid.push(row);
    }
    return grid;
  }

  public renderMatrix(): RgbTriplet[][] {
    const now = this.clockMs();
    this.reactive = this.reactive.filter((p) => p.expiresAtMs > now);
    if (this.overrideFrame && this.overrideFrame.expiresAtMs <= now) {
      this.overrideFrame = null;
    }

    if (this.overrideFrame) {
      return this.overrideFrame.matrix.map((row) => row.map((c) => [c[0], c[1], c[2]] as RgbTriplet));
    }

    const grid = this.renderBase(now);
    for (const pulse of this.reactive) {
      const total = Math.max(1, pulse.expiresAtMs - pulse.createdAtMs);
      const remaining = Math.max(0, pulse.expiresAtMs - now);
      const alpha = pulse.intensity * Math.sqrt(remaining / total);
      const targetRows = pulse.rows ?? Array.from({ length: this.profile.rows }, (_, i) => i);
      const targetCols = pulse.cols ?? Array.from({ length: this.profile.cols }, (_, i) => i);

      for (const r of targetRows) {
        if (r >= 0 && r < this.profile.rows) {
          for (const c of targetCols) {
            if (c >= 0 && c < this.profile.cols) {
              grid[r][c] = blendRgb(grid[r][c], pulse.color, alpha);
            }
          }
        }
      }
    }
    return grid;
  }

  public renderReports(varstore = VARSTORE_NOSTORE, ledId = 0x01): Uint8Array[] {
    const matrix = this.renderMatrix();
    const reports: Uint8Array[] = [];
    for (let rowIdx = 0; rowIdx < matrix.length; rowIdx += 1) {
      const row = matrix[rowIdx];
      let startCol = 0;
      while (startCol < row.length) {
        const chunk = row.slice(startCol, startCol + MAX_TRIPLETS_PER_REPORT);
        reports.push(
          buildRowRgbReport(
            rowIdx,
            chunk,
            startCol,
            this.profile.transactionId,
            varstore,
            ledId,
          ),
        );
        startCol += chunk.length;
      }
    }
    return reports;
  }
}
