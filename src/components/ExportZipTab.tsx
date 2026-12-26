import { Check, Copy, Download, FileCode2, FolderArchive, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  buildChromaZipBlob,
  BUNDLE_CATEGORIES,
  type BundleCategory,
  CHROMA_BUNDLE_FILES,
  downloadSingleTextFile,
  type IndexedBundleFile,
  triggerBlobDownload,
} from '../bundle';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function ExportZipTab() {
  const [category, setCategory] = useState<'All' | BundleCategory>('All');
  const [query, setQuery] = useState('');
  const [selectedPath, setSelectedPath] = useState<string>(CHROMA_BUNDLE_FILES[0].path);
  const [includedPaths, setIncludedPaths] = useState<Set<string>>(
    () => new Set(CHROMA_BUNDLE_FILES.map((f) => f.path)),
  );
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState('');
  const [copied, setCopied] = useState(false);

  const filteredFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return CHROMA_BUNDLE_FILES.filter((file) => {
      if (category !== 'All' && file.category !== category) return false;
      if (!q) return true;
      return (
        file.path.toLowerCase().includes(q) ||
        file.summary.toLowerCase().includes(q) ||
        file.category.toLowerCase().includes(q)
      );
    });
  }, [category, query]);

  const activeFile: IndexedBundleFile =
    CHROMA_BUNDLE_FILES.find((f) => f.path === selectedPath) ?? CHROMA_BUNDLE_FILES[0];

  const selectedFiles = useMemo(
    () => CHROMA_BUNDLE_FILES.filter((f) => includedPaths.has(f.path)),
    [includedPaths],
  );

  const totalRawBytes = useMemo(
    () => selectedFiles.reduce((sum, f) => sum + f.bytes, 0),
    [selectedFiles],
  );

  const totalLines = useMemo(
    () => selectedFiles.reduce((sum, f) => sum + f.lines, 0),
    [selectedFiles],
  );

  const toggleInclude = (path: string) => {
    setIncludedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };

  const handleSelectAll = () => {
    setIncludedPaths(new Set(CHROMA_BUNDLE_FILES.map((f) => f.path)));
  };

  const handleExportZip = async () => {
    if (selectedFiles.length === 0) {
      setExportMessage('Select at least one file to build the ZIP archive.');
      return;
    }
    setExporting(true);
    setExportMessage('Compressing chromaotg-mesh-bundle.zip...');
    try {
      const result = await buildChromaZipBlob(selectedFiles, 'chromaotg-mesh');
      triggerBlobDownload(result.blob, 'chromaotg-mesh-bundle.zip');
      setExportMessage(
        `Exported ${result.fileCount} files into chromaotg-mesh-bundle.zip (${formatBytes(result.sizeBytes)} compressed).`,
      );
    } catch (err) {
      setExportMessage(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setExporting(false);
    }
  };

  const handleCopyFile = async () => {
    try {
      await navigator.clipboard.writeText(activeFile.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Primary Export Action */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-line">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-ink text-balance">
            Export ZIP Bundle
          </h1>
          <p className="mt-1 text-sm text-ink-muted max-w-2xl">
            Download the complete ChromaOTG-Mesh source tree as a clean, DEFLATE-compressed ZIP archive wrapped under chromaotg-mesh/ with caches, secrets, and build artifacts excluded.
          </p>
        </div>

        <button
          type="button"
          disabled={exporting || selectedFiles.length === 0}
          onClick={() => void handleExportZip()}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-accent text-accent-ink text-sm font-semibold hover:bg-accent-hover disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FolderArchive className="w-4 h-4" />
          {exporting ? 'Building ZIP...' : `Download Full Tool (${selectedFiles.length} files)`}
        </button>
      </div>

      {/* Bundle Summary Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="rounded-xl bg-surface border border-line p-4">
          <div className="text-xs text-ink-muted">Files Selected</div>
          <div className="mt-1 font-mono text-2xl font-semibold text-ink tabular-nums">
            {selectedFiles.length} <span className="text-xs font-normal text-ink-subtle">/ {CHROMA_BUNDLE_FILES.length}</span>
          </div>
        </div>
        <div className="rounded-xl bg-surface border border-line p-4">
          <div className="text-xs text-ink-muted">Uncompressed Size</div>
          <div className="mt-1 font-mono text-2xl font-semibold text-ink tabular-nums">
            {formatBytes(totalRawBytes)}
          </div>
        </div>
        <div className="rounded-xl bg-surface border border-line p-4">
          <div className="text-xs text-ink-muted">Source Lines</div>
          <div className="mt-1 font-mono text-2xl font-semibold text-ink tabular-nums">
            {totalLines.toLocaleString()}
          </div>
        </div>
        <div className="rounded-xl bg-surface border border-line p-4">
          <div className="text-xs text-ink-muted">Archive Prefix</div>
          <div className="mt-1 font-mono text-lg font-semibold text-accent truncate">
            chromaotg-mesh/
          </div>
        </div>
      </div>

      {exportMessage && (
        <div className="rounded-lg bg-surface border border-line px-4 py-3 text-xs text-ink flex items-center justify-between gap-4">
          <span>{exportMessage}</span>
          <span className="font-mono text-ink-subtle whitespace-nowrap">DEFLATE level 6</span>
        </div>
      )}

      {/* Search & Category Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-surface border border-line">
          {BUNDLE_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                category === cat ? 'bg-surface-raised text-ink' : 'text-ink-muted hover:text-ink'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 md:w-64">
            <Search className="w-3.5 h-3.5 text-ink-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter files..."
              className="w-full rounded-lg bg-surface border border-line pl-8 pr-3 py-2 text-xs text-ink placeholder:text-ink-subtle"
            />
          </div>
          {selectedFiles.length < CHROMA_BUNDLE_FILES.length && (
            <button
              type="button"
              onClick={handleSelectAll}
              className="px-3 py-2 rounded-lg bg-surface border border-line text-xs text-ink hover:border-ink-subtle whitespace-nowrap cursor-pointer"
            >
              Select All
            </button>
          )}
        </div>
      </div>

      {/* Manifest List & Live Source Preview */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        <section className="xl:col-span-5 rounded-xl bg-surface border border-line overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-line-subtle flex items-center justify-between text-xs">
            <span className="font-medium text-ink">Archive Manifest</span>
            <span className="text-ink-subtle tabular-nums">{filteredFiles.length} shown</span>
          </div>

          <div className="divide-y divide-line-subtle overflow-y-auto max-h-[540px]">
            {filteredFiles.length === 0 ? (
              <div className="p-6 text-center text-xs text-ink-subtle">
                No bundled files match your current filter.
              </div>
            ) : (
              filteredFiles.map((file) => {
                const isSelected = file.path === activeFile.path;
                const isIncluded = includedPaths.has(file.path);
                return (
                  <div
                    key={file.path}
                    className={`flex items-start gap-3 px-4 py-3 transition-colors ${
                      isSelected ? 'bg-surface-raised' : 'hover:bg-surface-raised/45'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isIncluded}
                      onChange={() => toggleInclude(file.path)}
                      aria-label={`Include ${file.path} in ZIP`}
                      className="mt-1 accent-[#10d876] cursor-pointer shrink-0"
                    />
                    <button
                      type="button"
                      onClick={() => setSelectedPath(file.path)}
                      className="flex-1 text-left min-w-0 cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-medium text-ink truncate">
                          {file.path}
                        </span>
                        <span className="font-mono text-[11px] text-ink-muted tabular-nums shrink-0">
                          {formatBytes(file.bytes)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-ink-subtle line-clamp-1">{file.summary}</p>
                      <div className="mt-1 flex items-center gap-2 text-[11px] text-ink-subtle tabular-nums">
                        <span>{file.category}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{file.lines} lines</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">CRC32 {file.crc32}</span>
                      </div>
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </section>

        <section className="xl:col-span-7 rounded-xl bg-surface border border-line overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-line-subtle flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex items-center gap-2">
              <FileCode2 className="w-4 h-4 text-accent shrink-0" />
              <span className="font-mono text-xs font-medium text-ink truncate">{activeFile.path}</span>
              <span className="text-xs text-ink-subtle whitespace-nowrap">
                · {activeFile.lines} lines
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleCopyFile()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-surface-raised border border-line text-xs text-ink hover:border-ink-subtle whitespace-nowrap cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-accent" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={() => downloadSingleTextFile(activeFile)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-surface-raised border border-line text-xs text-ink hover:border-ink-subtle whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Save File
              </button>
            </div>
          </div>

          <pre className="flex-1 p-4 bg-canvas font-mono text-[11.5px] leading-relaxed text-[#ced8e5] overflow-auto max-h-[540px]">
            {activeFile.content}
          </pre>
        </section>
      </div>

      {/* Included Fixes & CLI Packaging Reference */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="rounded-xl bg-surface border border-line p-5 space-y-2.5">
          <h2 className="font-display text-base font-semibold text-ink">Verified Bundle Fixes Included</h2>
          <ul className="space-y-2 text-xs text-ink-muted leading-relaxed">
            <li>
              <strong className="font-mono text-ink">scripts/export_bundle.py</strong> - Added missing <span className="font-mono text-ink">Optional</span> typing import so CLI and Web UI ZIP exports run cleanly on Python 3.9+.
            </li>
            <li>
              <strong className="font-mono text-ink">protocol/RazerHidCodec.kt</strong> - Fixed broken newline literal inside <span className="font-mono text-ink">formatHexDump</span> and kept <span className="font-mono text-ink">buildRowRgbReport</span> parity with Python.
            </li>
            <li>
              <strong className="font-mono text-ink">tests/test_chroma_mesh.py</strong> - Consolidated PID gating, compositor TTL fallback, wire proxy auth, Kotlin sanity, and ZIP export tests into one runnable module.
            </li>
          </ul>
        </section>

        <section className="rounded-xl bg-surface border border-line p-5 space-y-2.5">
          <h2 className="font-display text-base font-semibold text-ink">Run After Unzipping</h2>
          <pre className="rounded-lg bg-canvas border border-line-subtle p-3 font-mono text-[11px] leading-relaxed text-ink-muted overflow-x-auto">
{`unzip chromaotg-mesh-bundle.zip && cd chromaotg-mesh
python3 tests/test_razer_hid.py
python3 tests/test_chroma_mesh.py
python3 net/wire_proxy.py --host 127.0.0.1 --port 8765`}
          </pre>
        </section>
      </div>
    </div>
  );
}
