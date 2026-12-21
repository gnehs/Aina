// Univer is the source of truth: run a command headless, capture its mutations, and compare a snapshot
// rebuilt from the tables against Univer's own snapshot.
import { CommandType, ICommandService, IUniverInstanceService, type ICellData, type IWorkbookData } from '@univerjs/core';
import { IGNORED, cellsOf, readResources, splitCell, type Captured } from './common';
import { stable } from './store';

const clone = <T>(x: T): T => (x === undefined ? x : JSON.parse(JSON.stringify(x)));

export function capture(univer: any) {
  const inj = univer.__getInjector();
  const inst = inj.get(IUniverInstanceService);
  const out: Captured[] = [];
  const sub = inj.get(ICommandService).onCommandExecuted((cmd: any) => {
    if (cmd.type !== CommandType.MUTATION || IGNORED(cmd.id)) return;
    const m: Captured = { id: cmd.id, params: clone(cmd.params), trigger: cmd.params?.trigger };
    if (cmd.id === 'sheet.mutation.set-range-values') {
      const wb = inst.getUnit(cmd.params.unitId);
      const ws = wb.getSheetBySheetId(cmd.params.subUnitId);
      m.cells = [];
      for (const [r, row] of Object.entries(cmd.params.cellValue ?? {}))
        for (const c of Object.keys(row as object)) {
          const raw = ws.getCellMatrix().getValue(+r, +c) as ICellData | undefined;
          const style = raw ? wb.getStyles().getStyleByCell(raw) : undefined;
          m.cells.push({ sheet: cmd.params.subUnitId, r: +r, c: +c, cell: raw ? { ...clone(raw), s: clone(style) ?? undefined } : null });
        }
    }
    out.push(m);
  });
  return {
    out,
    /** Wait until the formula engine stops emitting (it applies results asynchronously). */
    async settle(maxMs = 60_000) {
      const t0 = performance.now();
      let n = -1;
      while (n !== out.length && performance.now() - t0 < maxMs) { n = out.length; await new Promise((r) => setTimeout(r, 150)); }
    },
    stop() { sub.dispose(); },
  };
}

const a1 = (r: number, c: number) => { let s = ''; for (let x = c + 1; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s; return `${s}${r + 1}`; };
const rA1 = (g: any) => `${a1(g.startRow, g.startColumn)}:${a1(g.endRow, g.endColumn)}`;
const cleanDims = (d: Record<string, any> = {}) => Object.fromEntries(Object.entries(d).flatMap(([k, v]) => {
  const x = Object.fromEntries(Object.entries(v ?? {}).filter(([kk, vv]) => vv !== null && vv !== undefined && !(kk === 'hd' && vv === 0)));
  return Object.keys(x).length ? [[k, stable(x)]] : [];
}));

/** Flatten a snapshot to comparable strings: cells (value, formula, resolved style), merges, notes, validations, sizes, freeze. */
export function normalize(snap: IWorkbookData, opts: { formulaValues?: boolean } = {}) {
  const { notes, dvs } = readResources(snap);
  const out: Record<string, string> = {};
  for (const sheet of snap.sheetOrder) {
    const ws = snap.sheets[sheet]!;
    for (const { r, c, cell } of cellsOf(snap, sheet)) {
      const { tracked, calc } = splitCell(cell);
      if (!tracked && !calc) continue;
      out[`${sheet}!${a1(r, c)}`] = stable({ ...tracked, ...(opts.formulaValues === false ? {} : calc) });
    }
    out[`${sheet}#merges`] = (ws.mergeData ?? []).map(rA1).sort().join(' ');
    out[`${sheet}#size`] = `${ws.rowCount}x${ws.columnCount}`;
    out[`${sheet}#freeze`] = stable(ws.freeze ?? {});
    out[`${sheet}#rows`] = stable(cleanDims(ws.rowData as any));
    out[`${sheet}#cols`] = stable(cleanDims(ws.columnData as any));
    const ns: string[] = [];
    for (const cols of Object.values(notes[sheet] ?? {})) for (const n of Object.values(cols)) ns.push(`${a1(n.row, n.col)}=${n.note}`);
    out[`${sheet}#notes`] = ns.sort().join(' ');
    out[`${sheet}#dv`] = (dvs[sheet] ?? []).map((d: any) => `${d.type}:${d.formula1 ?? ''}@${(d.ranges as any[]).map(rA1).join(',')}`).sort().join(' ');
  }
  return out;
}

export function diff(expected: Record<string, string>, actual: Record<string, string>) {
  const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
  const bad: string[] = [];
  for (const k of keys) if (expected[k] !== actual[k]) bad.push(`${k}: want ${expected[k] ?? '∅'} got ${actual[k] ?? '∅'}`);
  return bad;
}
