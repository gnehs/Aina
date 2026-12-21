// Aina's storage-shaped intermediate format: one row per non-empty cell plus side tables.
// Each array maps 1:1 to a SQLite table in docs/decisions/15-6-spreadsheet-component.md.

export interface Range { r1: number; c1: number; r2: number; c2: number }

export type Scalar = string | number | boolean | null;

export interface RichRun { text: string; bold?: boolean; italic?: boolean; color?: string; link?: string }

export interface CellRow {
  sheetId: string;
  row: number;
  col: number;
  /** Cached or literal value. For formula cells this is the last computed result. */
  value: Scalar;
  /** Without the leading '='. */
  formula?: string;
  /** Text that must stay text even if it looks numeric (leading zeros, phone numbers). */
  forceText?: boolean;
  styleId?: string;
  rich?: RichRun[];
  link?: string;
}

export interface Border { style: 'thin' | 'medium' | 'thick' | 'dashed' | 'dotted' | 'double'; color?: string }

export interface Style {
  bg?: string;
  fg?: string;
  bold?: boolean;
  italic?: boolean;
  h?: 'left' | 'center' | 'right';
  v?: 'top' | 'middle' | 'bottom';
  wrap?: boolean;
  numFmt?: string;
  border?: { t?: Border; r?: Border; b?: Border; l?: Border };
}

export type ValidationRule = { kind: 'checkbox' } | { kind: 'list'; values: string[] };

export interface Sheet {
  id: string;
  name: string;
  order: number;
  freeze: { rows: number; cols: number };
  /** Pixels, keyed by 0-based index. */
  colWidths: Record<number, number>;
  rowHeights: Record<number, number>;
  merges: Range[];
  validations: Array<{ range: Range; rule: ValidationRule }>;
  notes: Array<{ row: number; col: number; text: string }>;
}

export interface Workbook {
  sheets: Sheet[];
  cells: CellRow[];
  styles: Record<string, Style>;
}

export const a1 = (row: number, col: number) => {
  let s = '';
  for (let c = col + 1; c > 0; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + ((c - 1) % 26)) + s;
  return `${s}${row + 1}`;
};

export const parseA1 = (ref: string) => {
  const m = /^([A-Z]+)(\d+)$/.exec(ref.replace(/\$/g, ''));
  if (!m) throw new Error(`bad ref ${ref}`);
  let col = 0;
  for (const ch of m[1]!) col = col * 26 + ch.charCodeAt(0) - 64;
  return { row: Number(m[2]) - 1, col: col - 1 };
};

export const parseRange = (ref: string): Range => {
  const [a, b = a] = ref.split(':');
  const s = parseA1(a!);
  const e = parseA1(b!);
  return { r1: s.row, c1: s.col, r2: e.row, c2: e.col };
};

export const rangeA1 = (r: Range) => (r.r1 === r.r2 && r.c1 === r.c2 ? a1(r.r1, r.c1) : `${a1(r.r1, r.c1)}:${a1(r.r2, r.c2)}`);

export function styleId(styles: Record<string, Style>, style: Style): string | undefined {
  const keys = Object.keys(style) as Array<keyof Style>;
  if (keys.length === 0) return undefined;
  const id = `s${Bun.hash(JSON.stringify(style, keys.sort())).toString(36)}`;
  styles[id] = style;
  return id;
}

/** Collapse single-cell validations into vertical runs per column. */
export function groupValidations(entries: Array<{ row: number; col: number; rule: ValidationRule }>) {
  const out: Sheet['validations'] = [];
  const sorted = [...entries].sort((a, b) => a.col - b.col || a.row - b.row);
  for (const e of sorted) {
    const last = out.at(-1);
    if (last && last.range.c1 === e.col && last.range.r2 === e.row - 1 && JSON.stringify(last.rule) === JSON.stringify(e.rule)) {
      last.range.r2 = e.row;
    } else {
      out.push({ range: { r1: e.row, c1: e.col, r2: e.row, c2: e.col }, rule: e.rule });
    }
  }
  return out;
}
