/**
 * ChromaOTG-Mesh TypeScript protocol core.
 * Byte-exact parity with protocol/razer_hid.py and protocol/RazerHidCodec.kt
 * for Razer Chroma 90-byte USB HID feature reports (VID 0x1532).
 */

export const REPORT_SIZE = 90;
export const RAZER_VID = 0x1532;

export const IDX_STATUS = 0;
export const IDX_TRANSACTION_ID = 1;
export const IDX_REMAINING_PACKETS_HI = 2;
export const IDX_REMAINING_PACKETS_LO = 3;
export const IDX_PROTOCOL_TYPE = 4;
export const IDX_DATA_SIZE = 5;
export const IDX_COMMAND_CLASS = 6;
export const IDX_COMMAND_ID = 7;
export const IDX_ARGS_START = 8;
export const IDX_ARGS_END = 88;
export const IDX_CRC = 88;
export const IDX_RESERVED = 89;

export const STATUS_NEW_COMMAND = 0x00;
export const CMD_CLASS_LED_EXTENDED = 0x0f;
export const CMD_SET_EFFECT_EXTENDED = 0x02;
export const CMD_SET_CUSTOM_FRAME = 0x03;

export const VARSTORE_NOSTORE = 0x00;
export const VARSTORE_STORE = 0x01;

export type RgbTriplet = [number, number, number];

export interface DeviceProfile {
  pid: number;
  name: string;
  rows: number;
  cols: number;
  transactionId: number;
  reportIndex: number;
  priceRange: string;
  switchType: string;
  notes: string;
}

export const KNOWN_PROFILES: DeviceProfile[] = [
  {
    pid: 0x0203,
    name: 'Razer BlackWidow Chroma',
    rows: 6,
    cols: 22,
    transactionId: 0xff,
    reportIndex: 0x00,
    priceRange: '$22 - $115 secondary',
    switchType: 'Mechanical',
    notes: 'First-gen Chroma mechanical board; standard 6x22 extended matrix layout.',
  },
  {
    pid: 0x021e,
    name: 'Razer Ornata Chroma',
    rows: 6,
    cols: 22,
    transactionId: 0xff,
    reportIndex: 0x00,
    priceRange: '$11 - $80+ secondary',
    switchType: 'Mecha-membrane',
    notes: 'Mecha-membrane hybrid; uses extended matrix custom frames over interface 0/2.',
  },
  {
    pid: 0x0221,
    name: 'Razer BlackWidow Chroma V2',
    rows: 6,
    cols: 22,
    transactionId: 0xff,
    reportIndex: 0x00,
    priceRange: '$22 - $115 secondary',
    switchType: 'Mechanical',
    notes: 'V2 chassis with wrist rest and macro column mapped across 22 columns.',
  },
  {
    pid: 0x022a,
    name: 'Razer Cynosa Chroma',
    rows: 6,
    cols: 22,
    transactionId: 0xff,
    reportIndex: 0x00,
    priceRange: '$8 - $50 secondary',
    switchType: 'Membrane',
    notes: 'Entry per-key RGB membrane board; full 6x22 row frame addressing.',
  },
  {
    pid: 0x024e,
    name: 'Razer BlackWidow V3',
    rows: 6,
    cols: 22,
    transactionId: 0x1f,
    reportIndex: 0x00,
    priceRange: '$35 - $95 secondary',
    switchType: 'Mechanical',
    notes: 'Uses transaction ID 0x1F; prefer varstore 0x00 (NOSTORE) for live FPS frames.',
  },
];

export function resolveProfile(pid: number, forcePid = false): DeviceProfile {
  const found = KNOWN_PROFILES.find((p) => p.pid === pid);
  if (found) return found;
  if (!forcePid) {
    throw new Error(
      `Unknown Razer PID 0x${pid.toString(16).toUpperCase().padStart(4, '0')}. Refusing raw writes without --force-pid.`,
    );
  }
  return {
    pid,
    name: `Forced Unmapped Razer Device (0x${pid.toString(16).toUpperCase().padStart(4, '0')})`,
    rows: 6,
    cols: 22,
    transactionId: 0xff,
    reportIndex: 0x00,
    priceRange: 'Unlisted',
    switchType: 'Unknown',
    notes: 'Forced override active. Capture descriptor details via --list-usb before permanent use.',
  };
}

export function computeCrc(report: Uint8Array): number {
  if (report.length < IDX_CRC) {
    throw new Error(`Report buffer too short for CRC: ${report.length}`);
  }
  let crc = 0;
  for (let i = IDX_REMAINING_PACKETS_HI; i < IDX_CRC; i += 1) {
    crc ^= report[i];
  }
  return crc & 0xff;
}

export function verifyCrc(report: Uint8Array): boolean {
  if (report.length !== REPORT_SIZE) return false;
  return report[IDX_CRC] === computeCrc(report);
}

export function buildReport(options: {
  commandClass: number;
  commandId: number;
  args?: number[] | Uint8Array;
  transactionId?: number;
  status?: number;
  remainingPackets?: number;
  protocolType?: number;
  dataSize?: number;
}): Uint8Array {
  const args = options.args ?? [];
  if (args.length > IDX_ARGS_END - IDX_ARGS_START) {
    throw new Error(`args length ${args.length} exceeds max 80 bytes`);
  }
  const transactionId = options.transactionId ?? 0xff;
  const status = options.status ?? STATUS_NEW_COMMAND;
  const remainingPackets = options.remainingPackets ?? 0;
  const protocolType = options.protocolType ?? 0x00;

  if (options.commandClass < 0 || options.commandClass > 0xff || options.commandId < 0 || options.commandId > 0xff) {
    throw new Error('commandClass and commandId must be 0..255');
  }
  if (transactionId < 0 || transactionId > 0xff) {
    throw new Error('transactionId must be 0..255');
  }

  const buf = new Uint8Array(REPORT_SIZE);
  buf[IDX_STATUS] = status & 0xff;
  buf[IDX_TRANSACTION_ID] = transactionId & 0xff;
  buf[IDX_REMAINING_PACKETS_HI] = (remainingPackets >> 8) & 0xff;
  buf[IDX_REMAINING_PACKETS_LO] = remainingPackets & 0xff;
  buf[IDX_PROTOCOL_TYPE] = protocolType & 0xff;
  buf[IDX_DATA_SIZE] = (options.dataSize ?? args.length) & 0xff;
  buf[IDX_COMMAND_CLASS] = options.commandClass & 0xff;
  buf[IDX_COMMAND_ID] = options.commandId & 0xff;

  for (let i = 0; i < args.length; i += 1) {
    buf[IDX_ARGS_START + i] = args[i] & 0xff;
  }
  buf[IDX_CRC] = computeCrc(buf);
  buf[IDX_RESERVED] = 0x00;
  return buf;
}

export function assertValidRgb(rgb: RgbTriplet): void {
  const [r, g, b] = rgb;
  if (!Number.isInteger(r) || r < 0 || r > 255 || !Number.isInteger(g) || g < 0 || g > 255 || !Number.isInteger(b) || b < 0 || b > 255) {
    throw new Error(`RGB values must be integers in 0..255, got (${r}, ${g}, ${b})`);
  }
}

export function buildStaticRgbReport(
  r: number,
  g: number,
  b: number,
  transactionId = 0xff,
  varstore = VARSTORE_STORE,
  ledId = 0x01,
): Uint8Array {
  assertValidRgb([r, g, b]);
  const args = [varstore & 0xff, ledId & 0xff, 0x01, 0x00, 0x00, 0x01, r & 0xff, g & 0xff, b & 0xff];
  return buildReport({
    commandClass: CMD_CLASS_LED_EXTENDED,
    commandId: CMD_SET_EFFECT_EXTENDED,
    args,
    transactionId,
  });
}

export function buildRowRgbReport(
  rowIndex: number,
  triplets: RgbTriplet[],
  startCol = 0,
  transactionId = 0xff,
  varstore = VARSTORE_NOSTORE,
  ledId = 0x01,
): Uint8Array {
  if (triplets.length === 0) {
    throw new Error('rgb triplets cannot be empty');
  }
  const stopCol = startCol + triplets.length - 1;
  const payload: number[] = [varstore & 0xff, ledId & 0xff, rowIndex & 0xff, startCol & 0xff, stopCol & 0xff];
  for (const trip of triplets) {
    assertValidRgb(trip);
    payload.push(trip[0], trip[1], trip[2]);
  }
  if (payload.length > 80) {
    throw new Error(`row payload ${payload.length} bytes exceeds 80-byte argument limit`);
  }
  return buildReport({
    commandClass: CMD_CLASS_LED_EXTENDED,
    commandId: CMD_SET_CUSTOM_FRAME,
    args: payload,
    transactionId,
  });
}

export function formatHexDump(report: Uint8Array, bytesPerLine = 16): string {
  const lines: string[] = [];
  for (let offset = 0; offset < report.length; offset += bytesPerLine) {
    const end = Math.min(offset + bytesPerLine, report.length);
    const bytes: string[] = [];
    for (let i = offset; i < end; i += 1) {
      bytes.push(report[i].toString(16).toUpperCase().padStart(2, '0'));
    }
    lines.push(`${offset.toString(16).toUpperCase().padStart(2, '0')}: ${bytes.join(' ')}`);
  }
  return lines.join('\n');
}

export function hexToRgb(hex: string): RgbTriplet {
  const clean = hex.replace('#', '').trim();
  if (clean.length !== 6) return [0, 255, 128];
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return [0, 255, 128];
  return [r, g, b];
}

export function rgbToHex([r, g, b]: RgbTriplet): string {
  return `#${[r, g, b].map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')).join('')}`;
}

export function formatHexByte(val: number): string {
  return `0x${(val & 0xff).toString(16).toUpperCase().padStart(2, '0')}`;
}

export function formatHexPid(pid: number): string {
  return `0x${(pid & 0xffff).toString(16).toUpperCase().padStart(4, '0')}`;
}

export function crc32String(text: string): string {
  const data = new TextEncoder().encode(text);
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc ^= data[i];
    for (let bit = 0; bit < 8; bit += 1) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).toUpperCase().padStart(8, '0');
}
