import { mkdirSync, writeFileSync } from 'node:fs';
import { createHeadlessUniver } from './headless';
import { a1, type Workbook } from './model';
import { applySideTables, fromUniverSnapshot, toUniver } from './univer-map';
import { readXlsx, writeXlsx } from './xlsx-exceljs';

const root = new URL('..', import.meta.url).pathname;
const out = (f: string) => `${root}out/${f}`;
mkdirSync(out(''), { recursive: true });
const fixture = process.argv[2] ?? `${root}fixtures/trip.xlsx`;

const { wb: model, dropped } = await readXlsx(fixture);
writeFileSync(out('model.json'), JSON.stringify(model, null, 1));
writeFileSync(out('dropped-on-import.json'), JSON.stringify(dropped, null, 1));
await writeXlsx(model, out('roundtrip-direct.xlsx'));

const t0 = performance.now();
const { api } = createHeadlessUniver();
const fwb = api.createWorkbook(toUniver(model));
applySideTables(api, fwb, model);
const formula = api.getFormula();
const loaded = performance.now();
const applied = formula.onCalculationResultApplied(10_000);
formula.executeCalculation();
await applied;
const calculated = performance.now();

const valueOf = (sheetId: string, row: number, col: number) => fwb.getSheetBySheetId(sheetId)!.getRange(row, col).getValue();
const sheetName = (id: string) => model.sheets.find((s) => s.id === id)!.name;
const near = (a: unknown, b: unknown) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-9 : String(a) === String(b));
const recalc = model.cells.filter((c) => c.formula).map((c) => {
  const now = valueOf(c.sheetId, c.row, c.col);
  return { cell: `${sheetName(c.sheetId)}!${a1(c.row, c.col)}`, formula: c.formula, fileValue: c.value, univerValue: now, same: near(c.value, now) };
});
writeFileSync(out('recalc-vs-file.json'), JSON.stringify(recalc, null, 1));

// An agent writes one cell over MCP; the server must find and recompute what depends on it.
const listId = model.sheets.find((s) => s.name === '清單')!.id;
const planId = model.sheets.find((s) => s.name === '行程')!.id;
const tDeps = performance.now();
const deps = await formula.getRangeDependents([{ unitId: 'wb', sheetId: listId, range: { startRow: 2, endRow: 2, startColumn: 5, endColumn: 5 } }]);
const tWrite = performance.now();
const before = recalc.map((r) => r.univerValue);
const appliedAfterWrite = formula.onCalculationResultApplied(10_000);
fwb.getSheetBySheetId(listId)!.getRange('F3').setValue(20000);
await appliedAfterWrite;
const tWritten = performance.now();
const changed = model.cells.filter((c) => c.formula).flatMap((c, i) => {
  const v = valueOf(c.sheetId, c.row, c.col);
  return near(before[i], v) ? [] : [{ cell: `${sheetName(c.sheetId)}!${a1(c.row, c.col)}`, before: before[i], after: v }];
});
const flatDeps = (t: Array<{ formula?: string; unitId?: string; subUnitId?: string; row?: number; column?: number; children?: unknown[] }>): string[] =>
  t.flatMap((n) => [`${n.subUnitId === planId ? '行程' : n.subUnitId === listId ? '清單' : n.subUnitId}!${a1(n.row ?? 0, n.column ?? 0)} ${n.formula ?? ''}`, ...flatDeps((n.children ?? []) as never)]);

const snap = fwb.save();
writeFileSync(out('univer-snapshot.json'), JSON.stringify(snap, null, 1));
const back: Workbook = fromUniverSnapshot(snap);
writeFileSync(out('model-from-univer.json'), JSON.stringify(back, null, 1));
await writeXlsx(back, out('roundtrip-univer.xlsx'));

const report = {
  timingsMs: {
    loadWorkbook: +(loaded - t0).toFixed(1),
    fullRecalc: +(calculated - loaded).toFixed(1),
    getRangeDependents: +(tWrite - tDeps).toFixed(1),
    writeAndIncrementalRecalc: +(tWritten - tWrite).toFixed(1),
  },
  recalcMismatches: recalc.filter((r) => !r.same),
  formulaCount: recalc.length,
  agentWrite: { cell: '清單!F3', from: 15000, to: 20000, dependentsReportedByEngine: flatDeps(deps as never), formulasThatChanged: changed },
  resourcesInSnapshot: (snap.resources ?? []).map((r) => r.name),
};
writeFileSync(out('headless-report.json'), JSON.stringify(report, null, 1));
console.log(JSON.stringify(report, null, 1));
process.exit(0);
