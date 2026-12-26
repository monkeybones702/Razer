/**
 * Physical key label lookup mapped to the standard 6x22 Razer Chroma matrix coordinates.
 * Unmapped slots represent spacing/stabilizer gaps in the physical deck.
 */

export const KEY_MATRIX_LABELS: (string | null)[][] = [
  // Row 0: Function row + nav + logo/top
  ['', 'ESC', '', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12', 'PRSC', 'SCRK', 'PAUS', '', '', '', ''],
  // Row 1: Number row + nav + numpad
  ['', '`', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '=', 'BKSP', 'INS', 'HOME', 'PGUP', 'NUM', '/', '*', '-'],
  // Row 2: QWERTY row
  ['', 'TAB', 'Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P', '[', ']', '\\', 'DEL', 'END', 'PGDN', '7', '8', '9', '+'],
  // Row 3: Home row
  ['', 'CAPS', 'A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', ';', "'", '', 'ENTR', '', '', '', '4', '5', '6', ''],
  // Row 4: Shift row
  ['', 'LSHF', '', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', ',', '.', '/', '', 'RSHF', '', 'UP', '', '1', '2', '3', 'ENT'],
  // Row 5: Bottom row
  ['', 'LCTL', 'WIN', 'LALT', '', '', '', 'SPC', '', '', '', 'RALT', 'FN', 'MENU', 'RCTL', 'LEFT', 'DOWN', 'RGHT', '', '0', '.', ''],
];

export const ROW_NAMES: string[] = [
  'Row 0 - Function & System',
  'Row 1 - Number & Numpad Top',
  'Row 2 - QWERTY & Nav',
  'Row 3 - Home Row',
  'Row 4 - Shift & Arrows Top',
  'Row 5 - Space & Modifiers',
];
