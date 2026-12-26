import { CheckCircle2, Gauge, Play, XCircle } from 'lucide-react';
import { useState } from 'react';
import { type DeviceProfile, formatHexByte, formatHexPid, KNOWN_PROFILES } from '../lib/razerHid';
import {
  type BenchmarkResult,
  runAllProtocolTests,
  runCompositorBenchmark,
  type TestResult,
} from '../lib/testSuite';

interface DiagnosticsProps {
  profile: DeviceProfile;
  forcePid: boolean;
}

export function Diagnostics({ profile, forcePid }: DiagnosticsProps) {
  const [results, setResults] = useState<TestResult[]>(() => runAllProtocolTests());
  const [benchFrames, setBenchFrames] = useState(200);
  const [benchmark, setBenchmark] = useState<BenchmarkResult | null>(null);

  const passCount = results.filter((r) => r.passed).length;

  const handleRunTests = () => {
    setResults(runAllProtocolTests());
  };

  const handleRunBench = () => {
    setBenchmark(runCompositorBenchmark(profile.pid, forcePid, benchFrames));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-line">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-ink text-balance">
            Diagnostics
          </h1>
          <p className="mt-1 text-sm text-ink-muted max-w-2xl">
            In-browser verification suite, compositor frame throughput benchmark, and Razer Chroma PID reference table.
          </p>
        </div>

        <div className="flex items-center gap-4 text-xs text-ink-muted tabular-nums">
          <span>
            Passed: <strong className="font-mono text-accent font-medium">{passCount}/{results.length}</strong>
          </span>
          <button
            type="button"
            onClick={handleRunTests}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover transition-colors whitespace-nowrap cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            Re-run Suite
          </button>
        </div>
      </div>

      {/* Test Results Table + FPS Benchmark */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <section className="xl:col-span-2 rounded-xl bg-surface border border-line overflow-hidden">
          <div className="px-5 py-4 border-b border-line-subtle flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-ink">Protocol and Compositor Checks</h2>
            <span className="font-mono text-xs text-ink-muted tabular-nums">
              {results.reduce((acc, r) => acc + r.durationMs, 0).toFixed(2)} ms total
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-line-subtle text-ink-subtle">
                  <th className="py-2.5 px-5 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium">Suite</th>
                  <th className="py-2.5 px-3 font-medium">Assertion</th>
                  <th className="py-2.5 px-5 font-medium text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-subtle">
                {results.map((r) => (
                  <tr key={r.id} className="hover:bg-surface-raised/50 transition-colors">
                    <td className="py-3 px-5 whitespace-nowrap">
                      {r.passed ? (
                        <span className="inline-flex items-center gap-1.5 text-accent font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Pass
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-danger font-medium">
                          <XCircle className="w-3.5 h-3.5" />
                          Fail
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-ink-muted whitespace-nowrap">{r.suite}</td>
                    <td className="py-3 px-3">
                      <div className="text-ink font-medium">{r.name}</div>
                      <div className="text-ink-subtle mt-0.5">{r.detail}</div>
                    </td>
                    <td className="py-3 px-5 text-right font-mono text-ink-muted tabular-nums whitespace-nowrap">
                      {r.durationMs.toFixed(3)} ms
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="rounded-xl bg-surface border border-line p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-ink">FPS Benchmark</h2>
            <Gauge className="w-4 h-4 text-ink-muted" />
          </div>
          <p className="text-xs text-ink-muted">
            Times full 6x22 wave rendering plus 90-byte XOR CRC report serialization for {profile.name}.
          </p>

          <div className="flex items-center gap-2">
            <select
              value={benchFrames}
              onChange={(e) => setBenchFrames(Number(e.target.value))}
              className="rounded-lg bg-canvas border border-line px-3 py-2 font-mono text-xs text-ink tabular-nums"
            >
              <option value={100}>100 frames</option>
              <option value={200}>200 frames</option>
              <option value={500}>500 frames</option>
            </select>
            <button
              type="button"
              onClick={handleRunBench}
              className="flex-1 px-3 py-2 rounded-lg bg-surface-raised border border-line text-xs font-medium text-ink hover:border-ink-subtle cursor-pointer whitespace-nowrap"
            >
              Run Benchmark
            </button>
          </div>

          {benchmark ? (
            <div className="rounded-lg bg-canvas border border-line-subtle p-4 space-y-2.5 text-xs">
              <div className="flex items-baseline justify-between">
                <span className="text-ink-muted">Sustained Rate</span>
                <span className="font-mono text-xl font-semibold text-accent tabular-nums">
                  {benchmark.fps.toFixed(1)} FPS
                </span>
              </div>
              <div className="flex justify-between pt-2 border-t border-line-subtle">
                <span className="text-ink-muted">Reports Verified</span>
                <span className="font-mono text-ink tabular-nums">{benchmark.totalReports}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink-muted">Elapsed Time</span>
                <span className="font-mono text-ink tabular-nums">{benchmark.elapsedMs.toFixed(2)} ms</span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink-muted">CRC Errors</span>
                <span className={`font-mono tabular-nums font-medium ${benchmark.crcErrors === 0 ? 'text-accent' : 'text-danger'}`}>
                  {benchmark.crcErrors}
                </span>
              </div>
            </div>
          ) : (
            <div className="rounded-lg bg-canvas border border-line-subtle p-4 text-xs text-ink-subtle">
              Click Run Benchmark to measure client-side frame encoding throughput.
            </div>
          )}

          <div className="pt-3 border-t border-line-subtle text-xs text-ink-muted space-y-1.5">
            <h3 className="text-ink font-medium">OTG Power and Hardware Notes</h3>
            <p className="text-ink-subtle leading-relaxed">
              Full-brightness mechanical Chroma decks can draw 400-500mA+. Use a powered USB OTG Y-cable or powered hub on Samsung Galaxy A16 (SM-S166V) to prevent brownouts.
            </p>
          </div>
        </section>
      </div>

      {/* Supported Device Profiles & Pricing Reference Table */}
      <section className="rounded-xl bg-surface border border-line overflow-hidden">
        <div className="px-5 py-4 border-b border-line-subtle flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-ink">Razer Chroma Device Profiles (VID 0x1532)</h2>
          <span className="text-xs text-ink-muted">OpenRazer lineage reference table</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-line-subtle text-ink-subtle">
                <th className="py-2.5 px-5 font-medium">PID</th>
                <th className="py-2.5 px-3 font-medium">Model Family</th>
                <th className="py-2.5 px-3 font-medium">Switch</th>
                <th className="py-2.5 px-3 font-medium">Matrix</th>
                <th className="py-2.5 px-3 font-medium">Tx ID</th>
                <th className="py-2.5 px-3 font-medium">Typical Price</th>
                <th className="py-2.5 px-5 font-medium">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-subtle">
              {KNOWN_PROFILES.map((item) => (
                <tr key={item.pid} className="hover:bg-surface-raised/50 transition-colors">
                  <td className="py-3 px-5 font-mono text-ink tabular-nums whitespace-nowrap">{formatHexPid(item.pid)}</td>
                  <td className="py-3 px-3 text-ink font-medium whitespace-nowrap">{item.name}</td>
                  <td className="py-3 px-3 text-ink-muted whitespace-nowrap">{item.switchType}</td>
                  <td className="py-3 px-3 font-mono text-ink-muted tabular-nums whitespace-nowrap">
                    {item.rows}x{item.cols}
                  </td>
                  <td className="py-3 px-3 font-mono text-ink tabular-nums whitespace-nowrap">
                    {formatHexByte(item.transactionId)}
                  </td>
                  <td className="py-3 px-3 font-mono text-ink-muted tabular-nums whitespace-nowrap">{item.priceRange}</td>
                  <td className="py-3 px-5 text-ink-subtle">{item.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
