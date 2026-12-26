import JSZip from 'jszip';
import { crc32String } from '../lib/razerHid';
import { type BundleCategory, type BundleFile, CORE_BUNDLE_FILES } from './coreFiles';
import { TOOL_BUNDLE_FILES } from './toolFiles';

export type { BundleCategory, BundleFile };

export interface IndexedBundleFile extends BundleFile {
  bytes: number;
  lines: number;
  crc32: string;
}

const ALL_RAW_FILES: BundleFile[] = [...CORE_BUNDLE_FILES, ...TOOL_BUNDLE_FILES].sort((a, b) =>
  a.path.localeCompare(b.path),
);

const encoder = new TextEncoder();

export const CHROMA_BUNDLE_FILES: IndexedBundleFile[] = ALL_RAW_FILES.map((file) => ({
  ...file,
  bytes: encoder.encode(file.content).byteLength,
  lines: file.content.split('\n').length,
  crc32: crc32String(file.content),
}));

export const BUNDLE_CATEGORIES: ('All' | BundleCategory)[] = [
  'All',
  'Protocol',
  'Compositor',
  'Android Kotlin',
  'Network & Scripts',
  'Tests & Docs',
];

export interface ZipBuildResult {
  blob: Blob;
  sizeBytes: number;
  fileCount: number;
  archiveNames: string[];
}

export async function buildChromaZipBlob(
  files: IndexedBundleFile[] = CHROMA_BUNDLE_FILES,
  prefix = 'chromaotg-mesh',
): Promise<ZipBuildResult> {
  const zip = new JSZip();
  const archiveNames: string[] = [];

  for (const file of files) {
    const arcname = prefix ? `${prefix}/${file.path}` : file.path;
    zip.file(arcname, file.content);
    archiveNames.push(arcname);
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return {
    blob,
    sizeBytes: blob.size,
    fileCount: files.length,
    archiveNames,
  };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadSingleTextFile(file: IndexedBundleFile): void {
  const basename = file.path.split('/').pop() ?? file.path;
  const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
  triggerBlobDownload(blob, basename);
}
