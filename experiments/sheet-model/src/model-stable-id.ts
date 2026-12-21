// Model B: every row and column has a stable id; one layout row per (sheet, axis) holds the order.
// Cells, merges, notes, dims and validation ranges are keyed by ids. Inserting a row rewrites only the layout row.
import type { IWorkbookData } from '@univerjs/core';
import type { Store, Tx } from './store';
import { bookMeta, cellsOf, put2, readResources, sheetMeta, writeResources, type Axis, type Captured, type SheetModel } from './common';
import { dvMutation } from './model-position';

type Row<T = any> = Record<string, any> & { data: T };
interface Layout { ids: number[]; next: number }
const sheetOf = (p: any) => (p.subUnitId ?? p.sheetId) as string;

/** Per-transaction cache of the layout rows, so a 5000-cell batch parses the id arrays once. */
const cache = new WeakMap<Tx, Map<string, Layout>>();
function layout(tx: Tx, sheet: string, axis: Axis): Layout {
  let m = cache.get(tx);
  if (!m) cache.set(tx, (m = new Map()));
  const key = `${sheet}:${axis}`;
  if (!m.has(key)) m.set(key, tx.get('axis', { sheet, axis })!);
  tx.dep('axis', { sheet, axis });
  return m.get(key)!;
}
function setLayout(tx: Tx, sheet: string, axis: Axis, l: Layout) {
  cache.get(tx)!.set(`${sheet}:${axis}`, l);
  tx.put('axis', { sheet, axis }, l);
}
const idAt = (l: Layout, pos: number) => { const id = l.ids[pos]; if (id === undefined) throw new Error(`no id at ${pos}`); return id; };

function toIdRanges(tx: Tx, sheet: string, ranges: any[]) {
  const R = layout(tx, sheet, 'r'); const C = layout(tx, sheet, 'c');
  return ranges.map((g) => ({ ...g, startRow: idAt(R, g.startRow), endRow: idAt(R, g.endRow), startColumn: idAt(C, g.startColumn), endColumn: idAt(C, g.endColumn) }));
}

function insert(tx: Tx, sheet: string, axis: Axis, k: number, n: number, info: any) {
  const l = layout(tx, sheet, axis);
  const fresh = Array.from({ length: n }, (_, i) => l.next + i);
  setLayout(tx, sheet, axis, { ids: [...l.ids.slice(0, k), ...fresh, ...l.ids.slice(k)], next: l.next + n });
  if (info) Object.values(info).forEach((d: any, i) => { if (d && Object.keys(d).length) tx.put('dim', { sheet, axis, id: fresh[i]! }, d); });
}

function remove(tx: Tx, sheet: string, axis: Axis, a: number, b: number) {
  const l = layout(tx, sheet, axis);
  const gone = l.ids.slice(a, b + 1);
  setLayout(tx, sheet, axis, { ids: [...l.ids.slice(0, a), ...l.ids.slice(b + 1)], next: l.next });
  const inList = `(${gone.join(',')})`;
  for (const t of ['cell', 'calc'] as const) for (const x of tx.scan(t, `sheet = ? AND ${axis} IN ${inList}`, [sheet]) as Row[]) tx.del(t, { sheet, r: x.r, c: x.c });
  for (const d of tx.scan('dim', `sheet = ? AND axis = ? AND id IN ${inList}`, [sheet, axis]) as Row[]) tx.del('dim', { sheet, axis, id: d.id });
  for (const x of tx.scan('note', `sheet = ? AND ${axis} IN ${inList}`, [sheet]) as Row[]) tx.del('note', { sheet, r: x.r, c: x.c });
}

export const stableIdModel: SheetModel = {
  name: 'stable-id',
  define(s: Store) {
    s.define('book', [['id', 'TEXT']]);
    s.define('sheet', [['sheet', 'TEXT']]);
    s.define('axis', [['sheet', 'TEXT'], ['axis', 'TEXT']]);
    s.define('cell', [['sheet', 'TEXT'], ['r', 'INTEGER'], ['c', 'INTEGER']]);
    s.define('calc', [['sheet', 'TEXT'], ['r', 'INTEGER'], ['c', 'INTEGER']], false);
    s.define('merge', [['sheet', 'TEXT'], ['r1', 'INTEGER'], ['c1', 'INTEGER']]);
    s.define('dim', [['sheet', 'TEXT'], ['axis', 'TEXT'], ['id', 'INTEGER']]);
    s.define('note', [['sheet', 'TEXT'], ['r', 'INTEGER'], ['c', 'INTEGER']]);
    s.define('dv', [['sheet', 'TEXT'], ['uid', 'TEXT']]);
  },

  importSnapshot(tx, snap) {
    const { notes, dvs, other } = readResources(snap);
    tx.put('book', { id: snap.id }, { ...bookMeta(snap), resources: other });
    for (const sheet of snap.sheetOrder) {
      const ws = snap.sheets[sheet]!;
      tx.put('sheet', { sheet }, sheetMeta(ws));
      const seq = (n: number) => ({ ids: Array.from({ length: n }, (_, i) => i + 1), next: n + 1 });
      tx.put('axis', { sheet, axis: 'r' }, seq(ws.rowCount!));
      tx.put('axis', { sheet, axis: 'c' }, seq(ws.columnCount!));
      cache.delete(tx);
      const R = layout(tx, sheet, 'r'); const C = layout(tx, sheet, 'c');
      for (const { r, c, cell } of cellsOf(snap, sheet)) put2(tx, { sheet, r: idAt(R, r), c: idAt(C, c) }, cell);
      for (const m of ws.mergeData ?? []) tx.put('merge', { sheet, r1: idAt(R, m.startRow), c1: idAt(C, m.startColumn) }, { r2: idAt(R, m.endRow), c2: idAt(C, m.endColumn) });
      for (const [i, d] of Object.entries(ws.rowData ?? {})) tx.put('dim', { sheet, axis: 'r', id: idAt(R, +i) }, d);
      for (const [i, d] of Object.entries(ws.columnData ?? {})) tx.put('dim', { sheet, axis: 'c', id: idAt(C, +i) }, d);
      for (const cols of Object.values(notes[sheet] ?? {})) for (const n of Object.values(cols)) {
        const { row, col, ...rest } = n; tx.put('note', { sheet, r: idAt(R, row), c: idAt(C, col) }, rest);
      }
      for (const rule of dvs[sheet] ?? []) tx.put('dv', { sheet, uid: rule.uid }, { ...rule, ranges: toIdRanges(tx, sheet, rule.ranges as any[]) });
    }
  },

  exportSnapshot(s) {
    const book = s.scan('book')[0]!.data;
    const { resources, ...meta } = book;
    const notes: Record<string, any> = {};
    const dvs: Record<string, any> = {};
    const sheets: Record<string, any> = {};
    for (const { sheet, data } of s.scan('sheet') as Row[]) {
      const get = (axis: Axis) => s.scan<Layout>('axis', 'sheet = ? AND axis = ?', [sheet, axis])[0]!.data;
      const R = get('r'); const C = get('c');
      const rp = new Map(R.ids.map((id, i) => [id, i])); const cp = new Map(C.ids.map((id, i) => [id, i]));
      const at = (m: Map<number, number>, id: number) => { const p = m.get(id); if (p === undefined) throw new Error(`orphan id ${id} in ${sheet}`); return p; };
      const cellData: Record<number, Record<number, any>> = {};
      for (const x of s.scan('cell', 'sheet = ?', [sheet]) as Row[]) (cellData[at(rp, x.r)] ??= {})[at(cp, x.c)] = { ...x.data };
      for (const x of s.scan('calc', 'sheet = ?', [sheet]) as Row[]) Object.assign(((cellData[at(rp, x.r)] ??= {})[at(cp, x.c)] ??= {}), x.data);
      const dims = (axis: Axis, m: Map<number, number>) => Object.fromEntries((s.scan('dim', 'sheet = ? AND axis = ?', [sheet, axis]) as Row[]).map((d) => [at(m, d.id), d.data]));
      const pos = (g: any) => ({ ...g, startRow: at(rp, g.startRow), endRow: at(rp, g.endRow), startColumn: at(cp, g.startColumn), endColumn: at(cp, g.endColumn) });
      sheets[sheet] = {
        ...data, rowCount: R.ids.length, columnCount: C.ids.length, cellData,
        mergeData: (s.scan('merge', 'sheet = ?', [sheet]) as Row[]).map((m) => ({ startRow: at(rp, m.r1), startColumn: at(cp, m.c1), endRow: at(rp, m.data.r2), endColumn: at(cp, m.data.c2) })),
        rowData: dims('r', rp), columnData: dims('c', cp),
      };
      for (const n of s.scan('note', 'sheet = ?', [sheet]) as Row[]) { const row = at(rp, n.r); const col = at(cp, n.c); ((notes[sheet] ??= {})[row] ??= {})[col] = { ...n.data, row, col }; }
      dvs[sheet] = (s.scan('dv', 'sheet = ?', [sheet]) as Row[]).map((d) => ({ ...d.data, ranges: d.data.ranges.map(pos) }));
    }
    return { ...meta, styles: {}, sheets, resources: writeResources(resources, notes, dvs) } as IWorkbookData;
  },

  locate(tx, sheet, r, c) {
    return { sheet, r: idAt(layout(tx, sheet, 'r'), r), c: idAt(layout(tx, sheet, 'c'), c) };
  },

  apply(tx, m: Captured) {
    const p = m.params;
    const sheet = sheetOf(p);
    switch (m.id) {
      case 'sheet.mutation.set-range-values':
        for (const x of m.cells!) put2(tx, this.locate(tx, x.sheet, x.r, x.c), x.cell);
        return;
      case 'sheet.mutation.insert-row': return insert(tx, sheet, 'r', p.range.startRow, p.range.endRow - p.range.startRow + 1, p.rowInfo);
      case 'sheet.mutation.insert-col': return insert(tx, sheet, 'c', p.range.startColumn, p.range.endColumn - p.range.startColumn + 1, p.colInfo);
      case 'sheet.mutation.remove-rows': return remove(tx, sheet, 'r', p.range.startRow, p.range.endRow);
      case 'sheet.mutation.remove-col': return remove(tx, sheet, 'c', p.range.startColumn, p.range.endColumn);
      case 'sheet.mutation.add-worksheet-merge':
        for (const g of toIdRanges(tx, sheet, p.ranges)) tx.put('merge', { sheet, r1: g.startRow, c1: g.startColumn }, { r2: g.endRow, c2: g.endColumn });
        return;
      case 'sheet.mutation.remove-worksheet-merge':
        for (const g of p.ranges) tx.del('merge', { sheet, r1: idAt(layout(tx, sheet, 'r'), g.startRow), c1: idAt(layout(tx, sheet, 'c'), g.startColumn) });
        return;
      case 'sheet.mutation.update-note-position': {
        const cur = (tx.scan('note', 'sheet = ?', [sheet]) as Row[]).find((n) => n.data.id === p.noteId)!;
        const to = this.locate(tx, sheet, p.newPosition.row, p.newPosition.col);
        if (to.r === cur.r && to.c === cur.c) return;
        tx.del('note', { sheet, r: cur.r, c: cur.c });
        tx.put('note', to, cur.data);
        return;
      }
      case 'sheet.mutation.update-note': { const { row, col, ...rest } = p.note; void row; void col; tx.put('note', this.locate(tx, sheet, p.row, p.col), rest); return; }
      case 'sheet.mutation.remove-note': tx.del('note', this.locate(tx, sheet, p.row, p.col)); return;
      case 'data-validation.mutation.addRule': case 'data-validation.mutation.removeRule': case 'data-validation.mutation.updateRule':
        return dvMutation(tx, m, (ranges) => toIdRanges(tx, sheet, ranges), sheet);
    }
    throw new Error(`unmapped mutation ${m.id}`);
  },

  /** Undoing a layout change drops ids; cells written into those rows or columns since then would be orphaned. */
  undoGuard(s, entries) {
    const out: Array<{ tbl: string; pk: string }> = [];
    const ownCells = new Set(entries.filter((x) => x.tbl === 'cell').map((x) => x.pk));
    for (const e of entries.filter((x) => x.tbl === 'axis' && x.before && x.after)) {
      const { sheet, axis } = JSON.parse(e.pk);
      const kept = new Set((JSON.parse(e.before!) as Layout).ids);
      const dropped = (JSON.parse(e.after!) as Layout).ids.filter((id) => !kept.has(id));
      if (!dropped.length) continue;
      for (const x of s.scan('cell', `sheet = ? AND ${axis} IN (${dropped.join(',')})`, [sheet]) as Row[]) {
        const pk = s.pkString('cell', x);
        if (!ownCells.has(pk)) out.push({ tbl: 'cell', pk });
      }
    }
    return out;
  },

  applyCalc(tx, m) {
    for (const x of m.cells!) {
      const key = { sheet: x.sheet, r: idAt(layoutNoDep(tx, x.sheet, 'r'), x.r), c: idAt(layoutNoDep(tx, x.sheet, 'c'), x.c) };
      const v = x.cell?.v;
      if (v === undefined || v === null) tx.del('calc', key); else tx.put('calc', key, { v, t: x.cell!.t });
    }
  },
};

function layoutNoDep(tx: Tx, sheet: string, axis: Axis): Layout {
  let m = cache.get(tx);
  if (!m) cache.set(tx, (m = new Map()));
  const key = `${sheet}:${axis}`;
  if (!m.has(key)) m.set(key, tx.get('axis', { sheet, axis })!);
  return m.get(key)!;
}
