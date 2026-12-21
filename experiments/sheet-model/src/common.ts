import type { ICellData, IWorkbookData } from '@univerjs/core';
import type { LogEntry, Store, Tx } from './store';

export type Axis = 'r' | 'c';
export interface Rng { startRow: number; endRow: number; startColumn: number; endColumn: number }

/** A mutation as Univer emitted it, plus each touched cell's full content read back right after it ran. */
export interface Captured {
  id: string;
  params: any;
  trigger?: string;
  cells?: Array<{ sheet: string; r: number; c: number; cell: ICellData | null }>;
}

export interface NoteRow { id: string; width: number; height: number; note: string; [k: string]: unknown }
export interface DvRow { uid: string; ranges: unknown; [k: string]: unknown }

export interface SheetModel {
  name: 'position' | 'stable-id';
  define(s: Store): void;
  importSnapshot(tx: Tx, snap: IWorkbookData): void;
  exportSnapshot(s: Store): IWorkbookData;
  /** Mutations with a trigger: one user or Agent action. */
  apply(tx: Tx, m: Captured): void;
  /** Trigger-less set-range-values from the formula engine: computed values only. */
  applyCalc(tx: Tx, m: Captured): void;
  /** Resolve an A1 position to the cell row key, registering the layout as a dependency. */
  locate(tx: Tx, sheet: string, r: number, c: number): Record<string, string | number>;
  /** Extra undo conflicts that value comparison cannot see. */
  undoGuard?(s: Store, entries: LogEntry[]): Array<{ tbl: string; pk: string }>;
}

const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));

/** Split a cell: formula cells keep v/t in the untracked calc table; everything else is the tracked row. */
export function splitCell(cell: ICellData | null | undefined): { tracked?: Record<string, unknown>; calc?: Record<string, unknown> } {
  if (!cell) return {};
  const c = clean(cell as Record<string, unknown>);
  if (c.s && typeof c.s === 'object') { c.s = clean(c.s as Record<string, unknown>); if (!Object.keys(c.s as object).length) delete c.s; }
  if (!Object.keys(c).length) return {};
  if (c.f || c.si) {
    const { v, t, ...rest } = c;
    return { tracked: rest, calc: v === undefined ? undefined : clean({ v, t }) };
  }
  return { tracked: c };
}

export const isCalcMutation = (m: Captured) => m.id === 'sheet.mutation.set-range-values' && !m.trigger && m.params.sourceFormulaData;

export const IGNORED = (id: string) => id.startsWith('formula.') || id.startsWith('doc.');

export function readResources(snap: IWorkbookData) {
  const res = Object.fromEntries((snap.resources ?? []).map((r) => [r.name, r.data ? JSON.parse(r.data) : {}]));
  const notes = (res.SHEET_NOTE_PLUGIN ?? {}) as Record<string, Record<string, Record<string, NoteRow & { row: number; col: number }>>>;
  const dvs = (res.SHEET_DATA_VALIDATION_PLUGIN ?? {}) as Record<string, DvRow[]>;
  const other = (snap.resources ?? []).filter((r) => r.name !== 'SHEET_NOTE_PLUGIN' && r.name !== 'SHEET_DATA_VALIDATION_PLUGIN');
  return { notes, dvs, other };
}

export function writeResources(other: IWorkbookData['resources'], notes: Record<string, any>, dvs: Record<string, any>) {
  return [...(other ?? []), { name: 'SHEET_NOTE_PLUGIN', data: JSON.stringify(notes) }, { name: 'SHEET_DATA_VALIDATION_PLUGIN', data: JSON.stringify(dvs) }];
}

/** Workbook- and sheet-level fields that are neither cells nor layout. */
export function bookMeta(snap: IWorkbookData) {
  const { sheets, resources, styles, ...book } = snap;
  void sheets; void resources; void styles;
  return book;
}
export function sheetMeta(ws: any) {
  const { cellData, mergeData, rowData, columnData, rowCount, columnCount, ...rest } = ws;
  void cellData; void mergeData; void rowData; void columnData; void rowCount; void columnCount;
  return rest;
}

export const cellsOf = (snap: IWorkbookData, sheet: string) => {
  const out: Array<{ r: number; c: number; cell: ICellData }> = [];
  for (const [r, row] of Object.entries(snap.sheets[sheet]!.cellData ?? {}))
    for (const [c, cell] of Object.entries(row as Record<string, ICellData>)) {
      const resolved = { ...cell, s: typeof cell.s === 'string' ? snap.styles[cell.s] : cell.s } as ICellData;
      out.push({ r: +r, c: +c, cell: resolved });
    }
  return out;
};

export function put2(tx: Tx, keyCell: Record<string, string | number>, cell: ICellData | null) {
  const { tracked, calc } = splitCell(cell);
  if (tracked) tx.put('cell', keyCell, tracked); else tx.del('cell', keyCell);
  if (calc) tx.put('calc', keyCell, calc); else tx.del('calc', keyCell);
}
