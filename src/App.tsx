/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { FolderArchive } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { buildChromaZipBlob, CHROMA_BUNDLE_FILES, triggerBlobDownload } from './bundle';
import { Diagnostics } from './components/Diagnostics';
import { ExportZipTab } from './components/ExportZipTab';
import { HidInspector } from './components/HidInspector';
import { MatrixStudio } from './components/MatrixStudio';
import { WireRelay } from './components/WireRelay';
import { type BaseMode, LayerCompositor } from './lib/layerCompositor';
import {
  type DeviceProfile,
  hexToRgb,
  KNOWN_PROFILES,
  type RgbTriplet,
  resolveProfile,
  VARSTORE_NOSTORE,
  verifyCrc,
} from './lib/razerHid';

type ActiveTab = 'matrix' | 'inspector' | 'relay' | 'diagnostics' | 'export';

const NAV_ITEMS: { id: ActiveTab; label: string }[] = [
  { id: 'matrix', label: 'Matrix Studio' },
  { id: 'inspector', label: 'HID Inspector' },
  { id: 'relay', label: 'Wire Relay' },
  { id: 'diagnostics', label: 'Diagnostics' },
  { id: 'export', label: 'Export ZIP' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('matrix');
  const [profile, setProfile] = useState<DeviceProfile>(
    () => KNOWN_PROFILES.find((p) => p.pid === 0x024e) ?? KNOWN_PROFILES[0],
  );
  const [selectedPidInput, setSelectedPidInput] = useState('0x024E');
  const [forcePid, setForcePid] = useState(false);
  const [pidError, setPidError] = useState('');

  const [baseMode, setBaseMode] = useState<BaseMode>('wave');
  const [baseColorHex, setBaseColorHex] = useState('#00d276');
  const [baseSpeed, setBaseSpeed] = useState(0.22);
  const [reactiveColorHex, setReactiveColorHex] = useState('#ff5a36');
  const [reactiveTtlMs, setReactiveTtlMs] = useState(550);
  const [overrideColorHex, setOverrideColorHex] = useState('#00b4ff');
  const [overrideTtlMs, setOverrideTtlMs] = useState(2500);
  const [fpsCap, setFpsCap] = useState(20);
  const [paused, setPaused] = useState(false);
  const [varstore, setVarstore] = useState(VARSTORE_NOSTORE);
  const [inspectedRow, setInspectedRow] = useState(2);

  const [framesRendered, setFramesRendered] = useState(0);
  const [droppedFrames, setDroppedFrames] = useState(0);
  const [activeLayer, setActiveLayer] = useState<'Base' | 'Reactive' | 'Override'>('Base');
  const [overrideRemainingMs, setOverrideRemainingMs] = useState(0);
  const [activeReactiveCount, setActiveReactiveCount] = useState(0);
  const [quickDownloading, setQuickDownloading] = useState(false);

  const compositorRef = useRef<LayerCompositor | null>(null);
  if (!compositorRef.current) {
    compositorRef.current = new LayerCompositor(profile);
  }

  const [matrix, setMatrix] = useState<RgbTriplet[][]>(() =>
    compositorRef.current!.renderMatrix(),
  );

  const applyPidSelection = useCallback((pidText: string, force: boolean) => {
    setSelectedPidInput(pidText);
    const cleaned = pidText.trim();
    const parsed = cleaned.toLowerCase().startsWith('0x')
      ? parseInt(cleaned, 16)
      : parseInt(cleaned, 16);

    if (Number.isNaN(parsed) || parsed < 0 || parsed > 0xffff) {
      setPidError('Enter a valid 16-bit hex PID (for example 0x024E).');
      return;
    }

    try {
      const next = resolveProfile(parsed, force);
      setProfile(next);
      setPidError('');
      compositorRef.current?.setProfile(next);
    } catch (err) {
      setPidError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handlePidChange = (val: string) => {
    applyPidSelection(val, forcePid);
  };

  const handleForcePidChange = (nextForce: boolean) => {
    setForcePid(nextForce);
    applyPidSelection(selectedPidInput, nextForce);
  };

  useEffect(() => {
    compositorRef.current?.setBase(baseMode, hexToRgb(baseColorHex), baseSpeed);
  }, [baseMode, baseColorHex, baseSpeed]);

  useEffect(() => {
    if (paused) return;
    const intervalMs = Math.max(16, Math.round(1000 / Math.max(1, Math.min(60, fpsCap))));
    const timer = window.setInterval(() => {
      const comp = compositorRef.current;
      if (!comp) return;
      const nextMatrix = comp.renderMatrix();
      setMatrix(nextMatrix);
      setActiveLayer(comp.getActiveLayerName());
      setOverrideRemainingMs(comp.getOverrideTtlRemainingMs());
      setActiveReactiveCount(comp.getActiveReactiveCount());

      const reports = comp.renderReports(varstore);
      const valid = reports.every((r) => verifyCrc(r));
      if (valid) {
        setFramesRendered((c) => c + 1);
      } else {
        setDroppedFrames((c) => c + 1);
      }
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [fpsCap, paused, varstore]);

  const handleKeyPulse = (row: number, col: number) => {
    const comp = compositorRef.current;
    if (!comp) return;
    const rows = [row - 1, row, row + 1].filter((r) => r >= 0 && r < profile.rows);
    const cols = [col - 1, col, col + 1].filter((c) => c >= 0 && c < profile.cols);
    comp.pushReactive({
      color: hexToRgb(reactiveColorHex),
      intensity: 1,
      ttlMs: reactiveTtlMs,
      rows,
      cols,
    });
    setMatrix(comp.renderMatrix());
    setActiveLayer(comp.getActiveLayerName());
    setActiveReactiveCount(comp.getActiveReactiveCount());
  };

  const handleRowPulse = (row: number) => {
    const comp = compositorRef.current;
    if (!comp) return;
    comp.pushReactive({
      color: hexToRgb(reactiveColorHex),
      intensity: 1,
      ttlMs: reactiveTtlMs,
      rows: [row],
      cols: null,
    });
    setMatrix(comp.renderMatrix());
    setActiveLayer(comp.getActiveLayerName());
    setActiveReactiveCount(comp.getActiveReactiveCount());
  };

  const handleBeatPulse = () => {
    const comp = compositorRef.current;
    if (!comp) return;
    comp.pushReactive({
      color: hexToRgb(reactiveColorHex),
      intensity: 0.92,
      ttlMs: reactiveTtlMs,
      rows: null,
      cols: null,
    });
    setMatrix(comp.renderMatrix());
    setActiveLayer(comp.getActiveLayerName());
    setActiveReactiveCount(comp.getActiveReactiveCount());
  };

  const handleSendOverride = () => {
    const comp = compositorRef.current;
    if (!comp) return;
    comp.setOverrideStatic(hexToRgb(overrideColorHex), overrideTtlMs, null, 'studio');
    setMatrix(comp.renderMatrix());
    setActiveLayer(comp.getActiveLayerName());
    setOverrideRemainingMs(comp.getOverrideTtlRemainingMs());
  };

  const handleClearOverride = () => {
    const comp = compositorRef.current;
    if (!comp) return;
    comp.clearOverride();
    setMatrix(comp.renderMatrix());
    setActiveLayer(comp.getActiveLayerName());
    setOverrideRemainingMs(0);
  };

  const handleLocalStatic = (rgb: RgbTriplet, ttlMs: number, setAsBase: boolean) => {
    const comp = compositorRef.current;
    if (!comp) return;
    if (setAsBase) {
      setBaseMode('static');
      setBaseColorHex(
        `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`,
      );
      comp.setBase('static', rgb, baseSpeed);
    } else {
      comp.setOverrideStatic(rgb, ttlMs, null, 'wire-relay');
    }
    setMatrix(comp.renderMatrix());
    setActiveLayer(comp.getActiveLayerName());
    setOverrideRemainingMs(comp.getOverrideTtlRemainingMs());
  };

  const handleLocalReactive = (
    rgb: RgbTriplet,
    intensity: number,
    ttlMs: number,
    rows: number[] | null,
  ) => {
    const comp = compositorRef.current;
    if (!comp) return;
    comp.pushReactive({ color: rgb, intensity, ttlMs, rows, cols: null });
    setMatrix(comp.renderMatrix());
    setActiveLayer(comp.getActiveLayerName());
    setActiveReactiveCount(comp.getActiveReactiveCount());
  };

  const handleQuickDownloadZip = async () => {
    setQuickDownloading(true);
    try {
      const result = await buildChromaZipBlob(CHROMA_BUNDLE_FILES, 'chromaotg-mesh');
      triggerBlobDownload(result.blob, 'chromaotg-mesh-bundle.zip');
    } finally {
      setQuickDownloading(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas text-ink flex flex-col">
      {/* Strict 3-zone single-row Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-canvas/95 backdrop-blur border-b border-line">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 h-15 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveTab('matrix')}
            className="font-display text-lg font-bold tracking-tight text-ink whitespace-nowrap shrink-0 cursor-pointer"
          >
            ChromaOTG-Mesh
          </button>

          <nav className="hidden md:flex items-center gap-6" aria-label="Primary navigation">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative py-1 text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active ? 'text-ink' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute left-0 right-0 -bottom-[17px] h-[2px] bg-accent" />
                  )}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              disabled={quickDownloading}
              onClick={() => void handleQuickDownloadZip()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FolderArchive className="w-3.5 h-3.5" />
              {quickDownloading ? 'Packing...' : 'Download ZIP'}
            </button>
          </div>
        </div>

        {/* Mobile single-line scrollable nav bar */}
        <div className="md:hidden border-t border-line-subtle px-4 py-2 overflow-x-auto">
          <div className="flex items-center gap-1 min-w-max">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'bg-surface-raised text-ink' : 'text-ink-muted'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Main Content Viewport */}
      <main className="flex-1 w-full max-w-[1380px] mx-auto px-4 sm:px-6 py-7">
        {activeTab === 'matrix' && (
          <MatrixStudio
            profile={profile}
            selectedPidInput={selectedPidInput}
            forcePid={forcePid}
            pidError={pidError}
            onPidChange={handlePidChange}
            onForcePidChange={handleForcePidChange}
            matrix={matrix}
            activeLayer={activeLayer}
            overrideRemainingMs={overrideRemainingMs}
            activeReactiveCount={activeReactiveCount}
            baseMode={baseMode}
            baseColorHex={baseColorHex}
            baseSpeed={baseSpeed}
            reactiveColorHex={reactiveColorHex}
            reactiveTtlMs={reactiveTtlMs}
            overrideColorHex={overrideColorHex}
            overrideTtlMs={overrideTtlMs}
            fpsCap={fpsCap}
            paused={paused}
            varstore={varstore}
            framesRendered={framesRendered}
            droppedFrames={droppedFrames}
            onBaseModeChange={setBaseMode}
            onBaseColorChange={setBaseColorHex}
            onBaseSpeedChange={setBaseSpeed}
            onReactiveColorChange={setReactiveColorHex}
            onReactiveTtlChange={setReactiveTtlMs}
            onOverrideColorChange={setOverrideColorHex}
            onOverrideTtlChange={setOverrideTtlMs}
            onFpsCapChange={setFpsCap}
            onTogglePause={() => setPaused((p) => !p)}
            onVarstoreChange={setVarstore}
            onKeyPulse={handleKeyPulse}
            onRowPulse={handleRowPulse}
            onBeatPulse={handleBeatPulse}
            onSendOverride={handleSendOverride}
            onClearOverride={handleClearOverride}
            onInspectRow={(row) => {
              setInspectedRow(row);
              setActiveTab('inspector');
            }}
          />
        )}

        {activeTab === 'inspector' && (
          <HidInspector
            profile={profile}
            matrix={matrix}
            inspectedRow={inspectedRow}
            onRowChange={setInspectedRow}
          />
        )}

        {activeTab === 'relay' && (
          <WireRelay
            profile={profile}
            fpsCap={fpsCap}
            paused={paused}
            framesRendered={framesRendered}
            droppedFrames={droppedFrames}
            overrideRemainingMs={overrideRemainingMs}
            onLocalStatic={handleLocalStatic}
            onLocalReactive={handleLocalReactive}
          />
        )}

        {activeTab === 'diagnostics' && (
          <Diagnostics profile={profile} forcePid={forcePid} />
        )}

        {activeTab === 'export' && <ExportZipTab />}
      </main>

      <footer className="border-t border-line-subtle py-4 px-4 sm:px-6">
        <div className="max-w-[1380px] mx-auto flex flex-wrap items-center justify-between gap-2 text-xs text-ink-subtle">
          <span>ChromaOTG-Mesh · VID 0x1532 · 90-byte HID Feature Reports</span>
          <button
            type="button"
            onClick={() => setActiveTab('export')}
            className="text-ink-muted hover:text-ink transition-colors cursor-pointer"
          >
            Inspect & Export Source Bundle ({CHROMA_BUNDLE_FILES.length} files)
          </button>
        </div>
      </footer>
    </div>
  );
}
