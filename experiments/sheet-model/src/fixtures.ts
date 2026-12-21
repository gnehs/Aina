import type { IWorkbookData } from '@univerjs/core';
import { createHeadlessUniver, loadAndRecalc } from './headless';

const bold = { bl: 1 };
const block = (bg: string) => ({ bg: { rgb: bg }, ht: 2, vt: 2, tb: 3 });

/** The spec's travel itinerary (same layout as experiments/univer-eval/src/make-fixture.ts), built directly as a Univer snapshot. */
export async function tripSnapshot(): Promise<IWorkbookData> {
  const plan: Record<number, Record<number, any>> = { 0: { 0: { v: '時間', s: bold } } };
  for (let i = 0; i < 10; i++) plan[0]![i + 1] = { v: 46395 + i, t: 2, s: { ...bold, n: { pattern: 'm/d' }, ht: 2 } };
  for (let h = 6; h <= 23; h++) (plan[h - 5] ??= {})[0] = { v: `${String(h).padStart(2, '0')}:00` };
  const put = (r: number, c: number, cell: any) => ((plan[r] ??= {})[c] = cell);
  put(3, 1, { v: 'BR198 TPE→NRT 08:50', s: block('#CFE2F3') });
  put(9, 10, { v: 'BR197 NRT→TPE 14:20', s: block('#CFE2F3') });
  put(19, 0, { v: '住宿' }); put(20, 0, { v: '交通' }); put(21, 0, { v: '花費' });
  put(19, 1, { v: '新宿 Hotel Gracery', s: block('#FFF2CC') });
  put(19, 5, { v: '京都 町家', s: block('#FFF2CC') });
  put(19, 9, { v: '大阪 難波', s: block('#FFF2CC') });
  put(20, 2, { v: 'JR Pass 7 日券', s: block('#D9EAD3') });
  put(9, 2, { v: '淺草寺' });
  put(11, 3, { v: '築地' });
  put(4, 11, { f: '=C10' });
  put(5, 11, { f: '=B4&"!"' });
  for (let i = 0; i < 10; i++) { const col = String.fromCharCode(66 + i); put(21, i + 1, { f: `=SUMIF(清單!$E$2:$E$8,${col}$1,清單!$F$2:$F$8)`, s: { n: { pattern: '#,##0' } } }); }

  const items: Array<[string, number, string, string, number, number, string]> = [
    ['機票', 1, '交通', '0225463000', 46395, 18000, '007'], ['JR Pass', 1, '交通', '0312345678', 46396, 15000, '100'],
    ['新宿住宿', 0, '住宿', '0352879000', 46395, 24000, '160'], ['京都住宿', 0, '住宿', '0752221111', 46399, 21000, '600'],
    ['一蘭', 0, '餐飲', '0012345', 46397, 1200, '005'], ['淺草寺', 1, '門票', '0000000', 46397, 0, '011'],
    ['大阪住宿', 0, '住宿', '0661234567', 46403, 9000, '542'],
  ];
  const list: Record<number, Record<number, any>> = { 0: {} };
  ['項目', '完成', '類別', '電話', '日期', '金額', '郵遞區號'].forEach((h, i) => (list[0]![i] = { v: h, s: { ...bold, bg: { rgb: '#434343' }, cl: { rgb: '#FFFFFF' } } }));
  items.forEach(([name, done, cat, phone, date, cost, zip], i) => {
    list[i + 1] = { 0: { v: name }, 1: { v: done, t: 2 }, 2: { v: cat }, 3: { v: phone, t: 4 }, 4: { v: date, t: 2, s: { n: { pattern: 'yyyy-mm-dd' } } }, 5: { v: cost, t: 2, s: { n: { pattern: '#,##0' } } }, 6: { v: zip, t: 4 } };
  });
  list[8] = { 1: { f: '=COUNTIF(B2:B8,1)' }, 5: { f: '=SUM(F2:F8)' } };
  list[9] = { 5: { f: '=ROUND(AVERAGE(F2:F8),0)' } };
  list[10] = { 5: { f: '=F9*2' } };
  list[12] = { 5: { f: '=XLOOKUP("JR Pass",A2:A8,F2:F8)' } };

  const merge = (r1: number, c1: number, r2: number, c2: number) => ({ startRow: r1, startColumn: c1, endRow: r2, endColumn: c2 });
  const data = {
    id: 'trip', name: 'trip', sheetOrder: ['plan', 'list'], styles: {},
    sheets: {
      plan: {
        id: 'plan', name: '行程', rowCount: 40, columnCount: 14, cellData: plan,
        freeze: { xSplit: 1, ySplit: 1, startRow: 1, startColumn: 1 },
        mergeData: [merge(3, 1, 7, 1), merge(9, 10, 13, 10), merge(19, 1, 19, 4), merge(19, 5, 19, 8), merge(19, 9, 19, 10), merge(20, 2, 20, 8)],
        rowData: { 0: { h: 30 }, ...Object.fromEntries(Array.from({ length: 18 }, (_, i) => [i + 1, { h: 24 }])) },
        columnData: { 0: { w: 56 }, ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, { w: 131 }])) },
      },
      list: {
        id: 'list', name: '清單', rowCount: 20, columnCount: 10, cellData: list,
        freeze: { xSplit: 0, ySplit: 1, startRow: 1, startColumn: 0 },
        columnData: { 0: { w: 98 }, 3: { w: 98 }, 4: { w: 84 } },
      },
    },
  };
  return build(data, (api, wb) => {
    wb.getSheetBySheetId('plan')!.getRange('C10').createOrUpdateNote({ note: '早上人少，七點前到', width: 160, height: 60 });
    const ls = wb.getSheetBySheetId('list')!;
    ls.getRange('A7').createOrUpdateNote({ note: '免費', width: 120, height: 40 });
    ls.getRange('B2:B8').setDataValidation(api.newDataValidation().requireCheckbox().build());
    ls.getRange('C2:C8').setDataValidation(api.newDataValidation().requireValueInList(['交通', '住宿', '餐飲', '門票']).build());
  });
}

/** 5000 rows x 20 columns, filled: 19 value columns and a per-row SUM in column T, plus a summary sheet. */
export async function bigSnapshot(rows = 5000): Promise<IWorkbookData> {
  const cellData: Record<number, Record<number, any>> = {};
  for (let r = 0; r < rows; r++) {
    const row: Record<number, any> = {};
    for (let c = 0; c < 19; c++) row[c] = c === 0 ? { v: `item-${r}` } : { v: r * 100 + c, t: 2 };
    row[19] = { f: `=SUM(B${r + 1}:S${r + 1})` };
    cellData[r] = row;
  }
  const data = {
    id: 'big', name: 'big', sheetOrder: ['big', 'sum'], styles: {},
    sheets: {
      big: {
        id: 'big', name: 'big', rowCount: rows + 10, columnCount: 22, cellData,
        freeze: { xSplit: 1, ySplit: 1, startRow: 1, startColumn: 1 },
        mergeData: [{ startRow: 2499, endRow: 2503, startColumn: 20, endColumn: 21 }],
        rowData: { 2600: { h: 40 } }, columnData: { 0: { w: 120 } },
      },
      sum: { id: 'sum', name: 'sum', rowCount: 10, columnCount: 5, cellData: { 0: { 0: { f: `=SUM(big!T1:T${rows})` } }, 1: { 0: { f: '=big!B2600' } } } },
    },
  };
  return build(data, (api, wb) => {
    const ws = wb.getSheetBySheetId('big')!;
    ws.getRange('C2700').createOrUpdateNote({ note: '查核', width: 120, height: 40 });
    ws.getRange('U2550:U2560').setDataValidation(api.newDataValidation().requireValueInList(['ok', 'ng']).build());
  });
}

async function build(data: unknown, side: (api: any, wb: any) => void): Promise<IWorkbookData> {
  const { univer, api } = createHeadlessUniver();
  const wb = await loadAndRecalc(api, data as never);
  side(api, wb);
  await new Promise((r) => setTimeout(r, 50));
  const snap = wb.save();
  univer.dispose();
  return snap;
}
