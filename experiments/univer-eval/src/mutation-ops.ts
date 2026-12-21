import { writeFileSync } from 'node:fs';
import { CommandType, ICommandService, type ICellData } from '@univerjs/core';
import { createHeadlessUniver } from './headless';

// Cell-level operations the backend stores (see docs/decisions/15-6-spreadsheet-component.md).
type Op =
  | { op: 'cell.set'; sheet: string; row: number; col: number; patch: ICellData }
  | { op: 'merge.add' | 'merge.remove'; sheet: string; range: [number, number, number, number] }
  | { op: 'rows.insert' | 'rows.remove'; sheet: string; at: number; count: number }
  | { op: 'cols.insert' | 'cols.remove'; sheet: string; at: number; count: number }
  | { op: 'col.width'; sheet: string; col: number; px: number }
  | { op: 'row.height'; sheet: string; row: number; px: number }
  | { op: 'side.raw'; sheet: string; kind: string; params: unknown }
  | { op: 'unmapped'; id: string };

type Range = { startRow: number; endRow: number; startColumn: number; endColumn: number };
const rng = (r: Range): [number, number, number, number] => [r.startRow, r.startColumn, r.endRow, r.endColumn];

/** One table per mutation id. A mutation not listed here must be rejected by the backend, not silently dropped. */
const translators: Record<string, (p: any) => Op[]> = {
  'sheet.mutation.set-range-values': (p) => Object.entries(p.cellValue as Record<string, Record<string, ICellData>>).flatMap(([r, row]) =>
    Object.entries(row).map(([c, patch]) => ({ op: 'cell.set', sheet: p.subUnitId, row: +r, col: +c, patch }) as Op)),
  'sheet.mutation.add-worksheet-merge': (p) => p.ranges.map((r: Range) => ({ op: 'merge.add', sheet: p.subUnitId, range: rng(r) })),
  'sheet.mutation.remove-worksheet-merge': (p) => p.ranges.map((r: Range) => ({ op: 'merge.remove', sheet: p.subUnitId, range: rng(r) })),
  'sheet.mutation.insert-row': (p) => [{ op: 'rows.insert', sheet: p.subUnitId, at: p.range.startRow, count: p.range.endRow - p.range.startRow + 1 }],
  'sheet.mutation.remove-rows': (p) => [{ op: 'rows.remove', sheet: p.subUnitId, at: p.range.startRow, count: p.range.endRow - p.range.startRow + 1 }],
  'sheet.mutation.insert-col': (p) => [{ op: 'cols.insert', sheet: p.subUnitId, at: p.range.startColumn, count: p.range.endColumn - p.range.startColumn + 1 }],
  'sheet.mutation.remove-col': (p) => [{ op: 'cols.remove', sheet: p.subUnitId, at: p.range.startColumn, count: p.range.endColumn - p.range.startColumn + 1 }],
  'sheet.mutation.set-worksheet-col-width': (p) => p.ranges.flatMap((r: Range) => Array.from({ length: r.endColumn - r.startColumn + 1 }, (_, i) =>
    ({ op: 'col.width', sheet: p.subUnitId, col: r.startColumn + i, px: typeof p.colWidth === 'number' ? p.colWidth : p.colWidth[i] }))),
  'sheet.mutation.set-worksheet-row-height': (p) => p.ranges.flatMap((r: Range) => Array.from({ length: r.endRow - r.startRow + 1 }, (_, i) =>
    ({ op: 'row.height', sheet: p.subUnitId, row: r.startRow + i, px: typeof p.rowHeight === 'number' ? p.rowHeight : p.rowHeight[i] }))),
  'sheet.mutation.update-note': (p) => [{ op: 'side.raw', sheet: p.sheetId ?? p.subUnitId, kind: 'note', params: p }],
  'data-validation.mutation.addRule': (p) => [{ op: 'side.raw', sheet: p.subUnitId, kind: 'data-validation', params: p }],
};

const { univer, api } = createHeadlessUniver();
const wb = api.createWorkbook({ id: 'wb', sheetOrder: ['s1'], sheets: { s1: { id: 's1', name: '行程', rowCount: 50, columnCount: 20 } } } as never);
const log: Array<{ id: string; trigger?: string; params: unknown; ops: Op[] }> = [];
univer.__getInjector().get(ICommandService).onCommandExecuted((cmd) => {
  if (cmd.type !== CommandType.MUTATION || cmd.id.startsWith('formula.') || cmd.id.startsWith('doc.')) return;
  const t = translators[cmd.id];
  log.push({ id: cmd.id, trigger: (cmd.params as { trigger?: string })?.trigger, params: cmd.params, ops: t ? t(cmd.params) : [{ op: "unmapped", id: cmd.id }] });
});

const ws = wb.getActiveSheet();
ws.getRange('B2').setValue('BR198 TPE→NRT');
ws.getRange('B2:B4').setBackground('#CFE2F3');
ws.getRange('B2:B4').merge();
ws.getRange('C2').setValue({ f: '=B2' } as never);
ws.insertRowBefore(1);
ws.setColumnWidth(1, 160);
ws.getRange('C6').createOrUpdateNote({ note: '早上人少', width: 160, height: 60 });
ws.getRange('D2:D5').setDataValidation(api.newDataValidation().requireCheckbox().build());
await new Promise((r) => setTimeout(r, 50));

const mergesAfterInsert = ws.getMergedRanges().map((r) => r.getA1Notation());
const c3 = ws.getRange('C3').getCellData();
const summary = log.map((l) => ({ id: l.id, trigger: l.trigger, ops: l.ops }));
writeFileSync(new URL('../out/mutation-ops.json', import.meta.url).pathname, JSON.stringify({ summary, mergesAfterInsert, formulaAfterInsert: c3 }, null, 1));
console.log(JSON.stringify({ mutationIds: log.map((l) => l.id), unmapped: summary.filter((s) => s.ops.some((o) => o.op === 'unmapped')).map((s) => s.id), mergesAfterInsert, formulaAfterInsert: c3 }, null, 1));
process.exit(0);
