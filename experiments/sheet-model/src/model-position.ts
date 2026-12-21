// Model A: cells keyed by integer (sheet, row, col). Structural changes move rows by del + put.
import type { IWorkbookData } from '@univerjs/core';
import type { Store, Tx } from './store';
import { bookMeta, cellsOf, put2, readResources, sheetMeta, writeResources, type Captured, type SheetModel } from './common';

type Row<T = any> = Record<string, any> & { data: T };
const sheetOf = (p: any) => (p.subUnitId ?? p.sheetId) as string;

/** Rewrite the rows of table t matched by `where` through `move` (null drops a row), as a keyed diff of put/del. */
function remap(tx: Tx, t: string, where: string, params: any[], move: (r: Row) => Row | null) {
  const rows = tx.scan(t, where, params) as Row[];
  const pkOf = (r: Row) => { const { data, ...pk } = r; void data; return pk; };
  const next = new Map<string, Row>();
  for (const r of rows) { const m = move(r); if (m) next.set(JSON.stringify(pkOf(m)), m); }
  for (const r of next.values()) tx.put(t, pkOf(r), r.data);
  for (const r of rows) if (!next.has(JSON.stringify(pkOf(r)))) tx.del(t, pkOf(r));
}

/** Insert (delta > 0) or remove (delta < 0) rows or columns at k, moving everything after it. */
function structural(tx: Tx, sheet: string, axis: 'r' | 'c', k: number, delta: number, info: any) {
  const [p1, p2] = axis === 'r' ? ['r1', 'r2'] : ['c1', 'c2'];
  const along = (field: string) => (r: Row) => (delta < 0 && r[field] < k - delta ? null : { ...r, [field]: r[field] + delta });
  remap(tx, 'cell', `sheet = ? AND ${axis} >= ?`, [sheet, k], along(axis));
  remap(tx, 'calc', `sheet = ? AND ${axis} >= ?`, [sheet, k], along(axis));
  remap(tx, 'dim', 'sheet = ? AND axis = ? AND i >= ?', [sheet, axis, k], along('i'));
  if (delta > 0 && info) Object.values(info).forEach((d: any, i) => { if (d && Object.keys(d).length) tx.put('dim', { sheet, axis, i: k + i }, d); });
  // Merges overlapping the change arrive as explicit remove/add mutations; only those wholly after it move here.
  const lastTouched = delta < 0 ? k - delta - 1 : k - 1;
  remap(tx, 'merge', `sheet = ? AND ${p1} > ?`, [sheet, lastTouched], (m) => ({ ...m, [p1]: m[p1] + delta, data: { ...m.data, [p2]: m.data[p2] + delta } }));
  const key = axis === 'r' ? 'rowCount' : 'columnCount';
  const st = tx.get('struct', { sheet });
  tx.put('struct', { sheet }, { ...st, [key]: st[key] + delta });
}

const range = (p: any, a: 'r' | 'c') => (a === 'r' ? [p.range.startRow, p.range.endRow] : [p.range.startColumn, p.range.endColumn]) as [number, number];

export const positionModel: SheetModel = {
  name: 'position',
  define(s: Store) {
    s.define('book', [['id', 'TEXT']]);
    s.define('sheet', [['sheet', 'TEXT']]);
    s.define('struct', [['sheet', 'TEXT']]);
    s.define('cell', [['sheet', 'TEXT'], ['r', 'INTEGER'], ['c', 'INTEGER']]);
    s.define('calc', [['sheet', 'TEXT'], ['r', 'INTEGER'], ['c', 'INTEGER']], false);
    s.define('merge', [['sheet', 'TEXT'], ['r1', 'INTEGER'], ['c1', 'INTEGER']]);
    s.define('dim', [['sheet', 'TEXT'], ['axis', 'TEXT'], ['i', 'INTEGER']]);
    s.define('note', [['sheet', 'TEXT'], ['id', 'TEXT']]);
    s.define('dv', [['sheet', 'TEXT'], ['uid', 'TEXT']]);
  },

  importSnapshot(tx, snap) {
    const { notes, dvs, other } = readResources(snap);
    tx.put('book', { id: snap.id }, { ...bookMeta(snap), resources: other });
    for (const sheet of snap.sheetOrder) {
      const ws = snap.sheets[sheet]!;
      tx.put('sheet', { sheet }, sheetMeta(ws));
      tx.put('struct', { sheet }, { rowCount: ws.rowCount, columnCount: ws.columnCount });
      for (const { r, c, cell } of cellsOf(snap, sheet)) put2(tx, { sheet, r, c }, cell);
      for (const m of ws.mergeData ?? []) tx.put('merge', { sheet, r1: m.startRow, c1: m.startColumn }, { r2: m.endRow, c2: m.endColumn });
      for (const [i, d] of Object.entries(ws.rowData ?? {})) tx.put('dim', { sheet, axis: 'r', i: +i }, d);
      for (const [i, d] of Object.entries(ws.columnData ?? {})) tx.put('dim', { sheet, axis: 'c', i: +i }, d);
      for (const cols of Object.values(notes[sheet] ?? {})) for (const n of Object.values(cols)) tx.put('note', { sheet, id: n.id }, n);
      for (const rule of dvs[sheet] ?? []) tx.put('dv', { sheet, uid: rule.uid }, rule);
    }
  },

  exportSnapshot(s) {
    const book = s.scan('book')[0]!.data;
    const { resources, ...meta } = book;
    const notes: Record<string, any> = {};
    const dvs: Record<string, any> = {};
    const sheets: Record<string, any> = {};
    for (const { sheet, data } of s.scan('sheet') as Row[]) {
      const st = s.scan('struct', 'sheet = ?', [sheet])[0]!.data;
      const cellData: Record<number, Record<number, any>> = {};
      for (const x of s.scan('cell', 'sheet = ?', [sheet]) as Row[]) (cellData[x.r] ??= {})[x.c] = { ...x.data };
      for (const x of s.scan('calc', 'sheet = ?', [sheet]) as Row[]) Object.assign(((cellData[x.r] ??= {})[x.c] ??= {}), x.data);
      const dims = (axis: string) => Object.fromEntries((s.scan('dim', 'sheet = ? AND axis = ?', [sheet, axis]) as Row[]).map((d) => [d.i, d.data]));
      sheets[sheet] = {
        ...data, rowCount: st.rowCount, columnCount: st.columnCount, cellData,
        mergeData: (s.scan('merge', 'sheet = ?', [sheet]) as Row[]).map((m) => ({ startRow: m.r1, startColumn: m.c1, endRow: m.data.r2, endColumn: m.data.c2 })),
        rowData: dims('r'), columnData: dims('c'),
      };
      for (const n of s.scan('note', 'sheet = ?', [sheet]) as Row[]) ((notes[sheet] ??= {})[n.data.row] ??= {})[n.data.col] = n.data;
      dvs[sheet] = (s.scan('dv', 'sheet = ?', [sheet]) as Row[]).map((d) => d.data);
    }
    return { ...meta, styles: {}, sheets, resources: writeResources(resources, notes, dvs) } as IWorkbookData;
  },

  locate(tx, sheet, r, c) {
    tx.dep('struct', { sheet });
    return { sheet, r, c };
  },

  apply(tx, m: Captured) {
    const p = m.params;
    const sheet = sheetOf(p);
    switch (m.id) {
      case 'sheet.mutation.set-range-values':
        for (const x of m.cells!) put2(tx, this.locate(tx, x.sheet, x.r, x.c), x.cell);
        return;
      case 'sheet.mutation.insert-row': { const [a, b] = range(p, 'r'); return structural(tx, sheet, 'r', a, b - a + 1, p.rowInfo); }
      case 'sheet.mutation.remove-rows': { const [a, b] = range(p, 'r'); return structural(tx, sheet, 'r', a, -(b - a + 1), null); }
      case 'sheet.mutation.insert-col': { const [a, b] = range(p, 'c'); return structural(tx, sheet, 'c', a, b - a + 1, p.colInfo); }
      case 'sheet.mutation.remove-col': { const [a, b] = range(p, 'c'); return structural(tx, sheet, 'c', a, -(b - a + 1), null); }
      case 'sheet.mutation.add-worksheet-merge':
        for (const g of p.ranges) { tx.dep('struct', { sheet }); tx.put('merge', { sheet, r1: g.startRow, c1: g.startColumn }, { r2: g.endRow, c2: g.endColumn }); }
        return;
      case 'sheet.mutation.remove-worksheet-merge':
        for (const g of p.ranges) { tx.dep('struct', { sheet }); tx.del('merge', { sheet, r1: g.startRow, c1: g.startColumn }); }
        return;
      case 'sheet.mutation.update-note-position': {
        const n = tx.get('note', { sheet, id: p.noteId });
        tx.put('note', { sheet, id: p.noteId }, { ...n, row: p.newPosition.row, col: p.newPosition.col });
        return;
      }
      case 'sheet.mutation.update-note': case 'sheet.mutation.remove-note':
        return noteMutation(tx, m);
      case 'data-validation.mutation.addRule': case 'data-validation.mutation.removeRule': case 'data-validation.mutation.updateRule':
        return dvMutation(tx, m, (r) => r, sheet);
    }
    throw new Error(`unmapped mutation ${m.id}`);
  },

  applyCalc(tx, m) {
    for (const x of m.cells!) { const v = x.cell?.v; if (v === undefined || v === null) tx.del('calc', { sheet: x.sheet, r: x.r, c: x.c }); else tx.put('calc', { sheet: x.sheet, r: x.r, c: x.c }, { v, t: x.cell!.t }); }
  },
};

function noteMutation(tx: Tx, m: Captured) {
  const p = m.params;
  const sheet = sheetOf(p);
  const existing = (tx.scan('note', 'sheet = ?', [sheet]) as Row[]).find((n) => n.data.row === p.row && n.data.col === p.col);
  if (m.id === 'sheet.mutation.remove-note') { if (existing) tx.del('note', { sheet, id: existing.data.id }); return; }
  tx.put('note', { sheet, id: p.note.id }, { ...p.note, row: p.row, col: p.col });
}

/** Univer's UpdateRuleType: 0 setting, 1 ranges, 2 options, 3 all. `conv` maps position ranges to the stored form. */
export function dvMutation(tx: Tx, m: Captured, conv: (ranges: any[]) => any[], sheet: string) {
  const p = m.params;
  if (m.id === 'data-validation.mutation.addRule') {
    for (const rule of [p.rule].flat()) tx.put('dv', { sheet, uid: rule.uid }, { ...rule, ranges: conv(rule.ranges) });
    return;
  }
  if (m.id === 'data-validation.mutation.removeRule') { for (const id of [p.ruleId].flat()) tx.del('dv', { sheet, uid: id }); return; }
  const cur = tx.get('dv', { sheet, uid: p.ruleId });
  const { type, payload } = p.payload;
  if (type === 1) tx.put('dv', { sheet, uid: p.ruleId }, { ...cur, ranges: conv(payload) });
  else if (type === 3) tx.put('dv', { sheet, uid: p.ruleId }, { ...cur, ...payload, ranges: conv(payload.ranges) });
  else tx.put('dv', { sheet, uid: p.ruleId }, { ...cur, ...payload });
}
