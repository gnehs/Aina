import type { ICellData, IWorkbookData, IWorksheetData } from '@univerjs/core';
import { parseRange } from './model';

/**
 * A one-sheet snapshot holding only `range`, shifted to A1, without freeze.
 * screenshot_sheet renders this so the range sits at a known position regardless of scroll.
 * Formulas become their cached values: the crop has no access to cells outside the range.
 */
export function cropSnapshot(snap: IWorkbookData, sheetName: string, a1Range: string): Partial<IWorkbookData> {
  const src = Object.values(snap.sheets).find((s) => s.name === sheetName);
  if (!src) throw new Error(`no sheet ${sheetName}`);
  const { r1, c1, r2, c2 } = parseRange(a1Range);
  const cellData: Record<number, Record<number, ICellData>> = {};
  for (const [r, row] of Object.entries(src.cellData ?? {})) {
    const ri = Number(r);
    if (ri < r1 || ri > r2) continue;
    for (const [c, cell] of Object.entries(row as Record<string, ICellData>)) {
      const ci = Number(c);
      if (ci < c1 || ci > c2) continue;
      const { f: _f, si: _si, ...rest } = cell;
      (cellData[ri - r1] ??= {})[ci - c1] = rest;
    }
  }
  const shift = <T>(o: Record<string, T> | undefined, lo: number, hi: number) =>
    Object.fromEntries(Object.entries(o ?? {}).flatMap(([k, v]) => (Number(k) >= lo && Number(k) <= hi ? [[Number(k) - lo, v]] : [])));
  const sheet: Partial<IWorksheetData> = {
    id: 'crop', name: sheetName,
    rowCount: r2 - r1 + 1, columnCount: c2 - c1 + 1,
    freeze: { xSplit: 0, ySplit: 0, startRow: -1, startColumn: -1 },
    defaultColumnWidth: src.defaultColumnWidth, defaultRowHeight: src.defaultRowHeight,
    cellData,
    rowData: shift(src.rowData as Record<string, unknown>, r1, r2) as IWorksheetData['rowData'],
    columnData: shift(src.columnData as Record<string, unknown>, c1, c2) as IWorksheetData['columnData'],
    mergeData: (src.mergeData ?? [])
      .filter((m) => m.endRow >= r1 && m.startRow <= r2 && m.endColumn >= c1 && m.startColumn <= c2)
      .map((m) => ({
        startRow: Math.max(m.startRow, r1) - r1, endRow: Math.min(m.endRow, r2) - r1,
        startColumn: Math.max(m.startColumn, c1) - c1, endColumn: Math.min(m.endColumn, c2) - c1,
      })),
  };
  return { id: `crop-${Date.now()}`, name: 'crop', sheetOrder: ['crop'], styles: snap.styles, sheets: { crop: sheet } };
}
