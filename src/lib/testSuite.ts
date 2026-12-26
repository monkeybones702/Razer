/**
 * Live in-browser verification suite mirroring tests/test_razer_hid.py and tests/test_chroma_mesh.py.
 */

import { LayerCompositor } from './layerCompositor';
import {
  buildRowRgbReport,
  buildStaticRgbReport,
  CMD_CLASS_LED_EXTENDED,
  CMD_SET_CUSTOM_FRAME,
  computeCrc,
  IDX_COMMAND_CLASS,
  IDX_COMMAND_ID,
  IDX_CRC,
  REPORT_SIZE,
  resolveProfile,
  verifyCrc,
} from './razerHid';

export interface TestResult {
  id: string;
  suite: string;
  name: string;
  passed: boolean;
  detail: string;
  durationMs: number;
}

class FakeClock {
  public now: number;
  constructor(initialMs = 10000) {
    this.now = initialMs;
  }
  public read = (): number => this.now;
  public advance(ms: number): void {
    this.now += ms;
  }
}

function runTest(id: string, suite: string, name: string, fn: () => string): TestResult {
  const start = performance.now();
  try {
    const detail = fn();
    return {
      id,
      suite,
      name,
      passed: true,
      detail,
      durationMs: Math.round((performance.now() - start) * 1000) / 1000,
    };
  } catch (err) {
    return {
      id,
      suite,
      name,
      passed: false,
      detail: err instanceof Error ? err.message : String(err),
      durationMs: Math.round((performance.now() - start) * 1000) / 1000,
    };
  }
}

function assertEqual<T>(actual: T, expected: T, label: string): void {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

export function runAllProtocolTests(): TestResult[] {
  return [
    runTest('hid-1', 'Protocol Core', 'Static RGB report is 90 bytes with CRC 0x7B', () => {
      const rep = buildStaticRgbReport(0, 255, 128, 0xff, 0x01, 0x01);
      assertEqual(rep.length, REPORT_SIZE, 'length');
      assertEqual(verifyCrc(rep), true, 'verifyCrc');
      assertEqual(rep[IDX_CRC], 0x7b, 'CRC byte');
      return '90 bytes, XOR CRC = 0x7B (matches Python dry-run fixture)';
    }),
    runTest('hid-2', 'Protocol Core', 'XOR CRC tamper detection catches flipped bit', () => {
      const rep = buildStaticRgbReport(0, 255, 128, 0xff, 0x01, 0x01);
      const tampered = new Uint8Array(rep);
      tampered[16] ^= 0x01;
      assertEqual(verifyCrc(tampered), false, 'tampered verifyCrc');
      return `Original CRC 0x${computeCrc(rep).toString(16).toUpperCase()}, tampered rejected`;
    }),
    runTest('hid-3', 'Protocol Core', 'Short buffer rejected before USB transfer', () => {
      let threw = false;
      try {
        computeCrc(new Uint8Array(32));
      } catch {
        threw = true;
      }
      assertEqual(threw, true, 'computeCrc throws on 32-byte buffer');
      assertEqual(verifyCrc(new Uint8Array(89)), false, 'verifyCrc rejects 89 bytes');
      return '32-byte CRC threw error and 89-byte frame returned false';
    }),
    runTest('hid-4', 'Protocol Core', 'Out-of-range RGB values hard-fail', () => {
      let threw = false;
      try {
        buildStaticRgbReport(300, 0, 0);
      } catch {
        threw = true;
      }
      assertEqual(threw, true, 'throws on r=300');
      return 'Rejected RGB channel 300 outside 0..255';
    }),
    runTest('hid-5', 'Protocol Core', 'Row-based custom frame encodes header and triplets', () => {
      const rep = buildRowRgbReport(2, [[255, 0, 0], [0, 255, 0], [0, 0, 255]], 4, 0x1f, 0x00, 0x01);
      assertEqual(rep.length, REPORT_SIZE, 'length');
      assertEqual(rep[IDX_COMMAND_CLASS], CMD_CLASS_LED_EXTENDED, 'command class');
      assertEqual(rep[IDX_COMMAND_ID], CMD_SET_CUSTOM_FRAME, 'command id');
      assertEqual(rep[8], 0x00, 'varstore NOSTORE');
      assertEqual(rep[10], 2, 'row index');
      assertEqual(rep[11], 4, 'start col');
      assertEqual(rep[12], 6, 'stop col');
      assertEqual(verifyCrc(rep), true, 'verifyCrc');
      return 'Row 2, cols 4..6 encoded with NOSTORE (0x00) and valid CRC';
    }),
    runTest('pid-1', 'PID Safety', 'Unmapped PID rejected without --force-pid', () => {
      let threw = false;
      try {
        resolveProfile(0x9999, false);
      } catch {
        threw = true;
      }
      assertEqual(threw, true, 'throws on 0x9999');
      return 'Refused raw write to unknown PID 0x9999';
    }),
    runTest('pid-2', 'PID Safety', 'Unmapped PID allowed with explicit --force-pid', () => {
      const prof = resolveProfile(0x9999, true);
      assertEqual(prof.pid, 0x9999, 'pid');
      assertEqual(prof.rows, 6, 'rows');
      assertEqual(prof.cols, 22, 'cols');
      return 'Resolved fallback 6x22 profile for forced PID 0x9999';
    }),
    runTest('comp-1', 'Compositor', 'Layer priority and TTL expiration fall back cleanly', () => {
      const clock = new FakeClock(10000);
      const prof = resolveProfile(0x024e);
      const comp = new LayerCompositor(prof, clock.read);
      comp.setBase('static', [10, 20, 30]);
      comp.pushReactive({ color: [210, 20, 30], intensity: 1, ttlMs: 500, rows: [0], cols: [0] });

      const matReactive = comp.renderMatrix();
      assertEqual(matReactive[0][0][0], 210, 'reactive red');
      assertEqual(matReactive[1][0][0], 10, 'base red');

      comp.setOverrideStatic([0, 255, 0], 200);
      const matOverride = comp.renderMatrix();
      assertEqual(matOverride[0][0][1], 255, 'override green');

      clock.advance(250);
      assertEqual(comp.getOverrideTtlRemainingMs(), 0, 'override expired');
      const matAfterOverride = comp.renderMatrix();
      assertEqual(matAfterOverride[1][0][0], 10, 'base restored on untouched cell');
      if (matAfterOverride[0][0][0] <= 10) {
        throw new Error('Reactive pulse should still remain active after override expired');
      }

      clock.advance(300);
      const matBase = comp.renderMatrix();
      assertEqual(matBase[0][0][0], 10, 'full fallback to base');
      return 'Override -> Reactive -> Base fallback verified across 550ms timeline';
    }),
    runTest('comp-2', 'Compositor', '6x22 matrix renders 6 CRC-valid NOSTORE row reports', () => {
      const prof = resolveProfile(0x024e);
      const comp = new LayerCompositor(prof);
      comp.setBase('wave', [0, 255, 128], 0.35);
      const reports = comp.renderReports(0x00);
      assertEqual(reports.length, 6, 'row report count');
      for (const rep of reports) {
        assertEqual(verifyCrc(rep), true, 'row crc');
        assertEqual(rep[8], 0x00, 'NOSTORE byte');
      }
      return '6 row reports validated (540 bytes total, 0 CRC errors)';
    }),
  ];
}

export interface BenchmarkResult {
  frames: number;
  totalReports: number;
  elapsedMs: number;
  fps: number;
  crcErrors: number;
}

export function runCompositorBenchmark(pid: number, forcePid: boolean, frames = 200): BenchmarkResult {
  const prof = resolveProfile(pid, forcePid);
  const comp = new LayerCompositor(prof);
  comp.setBase('wave', [0, 255, 128], 0.5);

  let crcErrors = 0;
  let totalReports = 0;
  const start = performance.now();
  for (let i = 0; i < frames; i += 1) {
    const reports = comp.renderReports(0x00);
    for (const r of reports) {
      if (!verifyCrc(r)) crcErrors += 1;
    }
    totalReports += reports.length;
  }
  const elapsedMs = Math.max(0.01, performance.now() - start);
  const fps = (frames / elapsedMs) * 1000;
  return {
    frames,
    totalReports,
    elapsedMs: Math.round(elapsedMs * 100) / 100,
    fps: Math.round(fps * 10) / 10,
    crcErrors,
  };
}
