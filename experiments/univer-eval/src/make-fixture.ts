import ExcelJS from 'exceljs';

const OUT = new URL('../fixtures/trip.xlsx', import.meta.url).pathname;
const DAYS = 10;
const start = Date.UTC(2027, 0, 8);
const day = (i: number) => new Date(start + i * 86_400_000);
const thin = { style: 'thin' as const, color: { argb: 'FF7F7F7F' } };
const box = { top: thin, left: thin, bottom: thin, right: thin };
const fill = (argb: string) => ({ type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb } });

const wb = new ExcelJS.Workbook();
const plan = wb.addWorksheet('行程', { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] });
const list = wb.addWorksheet('清單', { views: [{ state: 'frozen', xSplit: 0, ySplit: 1 }] });

plan.getColumn(1).width = 8;
for (let c = 2; c <= DAYS + 1; c++) plan.getColumn(c).width = 18;
plan.getCell(1, 1).value = '時間';
for (let i = 0; i < DAYS; i++) {
  const cell = plan.getCell(1, i + 2);
  cell.value = day(i);
  cell.numFmt = 'm/d';
  cell.font = { bold: true };
  cell.alignment = { horizontal: 'center' };
}
plan.getRow(1).height = 30;
for (let h = 6; h <= 23; h++) {
  const r = h - 4;
  plan.getCell(r, 1).value = `${String(h).padStart(2, '0')}:00`;
  plan.getRow(r).height = 24;
}

const block = (range: string, text: string, bg: string, fg: string) => {
  plan.mergeCells(range);
  const cell = plan.getCell(range.split(':')[0]!);
  cell.value = text;
  cell.fill = fill(bg);
  cell.font = { color: { argb: fg } };
  cell.alignment = { wrapText: true, horizontal: 'center', vertical: 'middle' };
  cell.border = box;
};
block('B4:B8', 'BR198 TPE→NRT\n08:50 起飛 13:00 抵達\n座位 34K', 'FFCFE2F3', 'FF1F4E79');
block('K10:K14', 'BR197 NRT→TPE\n14:20 起飛\n座位 35A', 'FFCFE2F3', 'FF1F4E79');

plan.getCell('A20').value = '住宿';
plan.getCell('A21').value = '交通';
plan.getCell('A22').value = '花費';
block('B20:E20', '新宿 Hotel Gracery\n確認碼 0012345', 'FFFFF2CC', 'FF7F6000');
block('F20:I20', '京都 町家', 'FFFFF2CC', 'FF7F6000');
block('J20:K20', '大阪 難波', 'FFFFF2CC', 'FF7F6000');
block('C21:I21', 'JR Pass 7 日券', 'FFD9EAD3', 'FF274E13');

plan.getCell('C10').value = '淺草寺';
plan.getCell('C10').note = '早上人少，七點前到';
plan.getCell('D12').value = { text: '築地預約', hyperlink: 'https://example.com/tsukiji' };
plan.getCell('E12').value = { richText: [{ text: '晚餐 ', font: { bold: true } }, { text: '一蘭\n第二家備案', font: { italic: true, color: { argb: 'FFC00000' } } }] };
plan.getCell('E12').alignment = { wrapText: true, vertical: 'top', horizontal: 'left' };

const items = [
  { name: '機票', done: true, cat: '交通', phone: '0225463000', date: day(0), cost: 18000, zip: '007' },
  { name: 'JR Pass', done: true, cat: '交通', phone: '0312345678', date: day(1), cost: 15000, zip: '100' },
  { name: '新宿住宿', done: false, cat: '住宿', phone: '0352879000', date: day(0), cost: 24000, zip: '160' },
  { name: '京都住宿', done: false, cat: '住宿', phone: '0752221111', date: day(4), cost: 21000, zip: '600' },
  { name: '一蘭', done: false, cat: '餐飲', phone: '0012345', date: day(2), cost: 1200, zip: '005' },
  { name: '淺草寺', done: true, cat: '門票', phone: '0000000', date: day(2), cost: 0, zip: '011' },
  { name: '大阪住宿', done: false, cat: '住宿', phone: '0661234567', date: day(8), cost: 9000, zip: '542' },
];
const headers = ['項目', '完成', '類別', '電話', '日期', '金額', '郵遞區號'];
headers.forEach((h, i) => {
  const c = list.getCell(1, i + 1);
  c.value = h;
  c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  c.fill = fill('FF434343');
});
items.forEach((it, i) => {
  const r = i + 2;
  list.getCell(r, 1).value = it.name;
  list.getCell(r, 2).value = it.done;
  list.getCell(r, 2).dataValidation = { type: 'list', allowBlank: true, formulae: ['"TRUE,FALSE"'] };
  list.getCell(r, 3).value = it.cat;
  list.getCell(r, 3).dataValidation = { type: 'list', allowBlank: true, formulae: ['"交通,住宿,餐飲,門票"'] };
  list.getCell(r, 4).value = it.phone;
  list.getCell(r, 4).numFmt = '@';
  list.getCell(r, 5).value = it.date;
  list.getCell(r, 5).numFmt = 'yyyy-mm-dd';
  list.getCell(r, 6).value = it.cost;
  list.getCell(r, 6).numFmt = '#,##0';
  list.getCell(r, 7).value = it.zip;
  list.getCell(r, 7).numFmt = '@';
});
list.getColumn(1).width = 14;
list.getColumn(4).width = 14;
list.getColumn(5).width = 12;

const sum = items.reduce((a, b) => a + b.cost, 0);
const formulas: Array<[ExcelJS.Worksheet, string, string, ExcelJS.CellValue]> = [
  [list, 'F9', 'SUM(F2:F8)', sum],
  [list, 'B9', 'COUNTIF(B2:B8,TRUE)', items.filter((i) => i.done).length],
  [list, 'F10', 'ROUND(AVERAGE(F2:F8),0)', Math.round(sum / items.length)],
  [list, 'F11', 'F9*2', 1],
  [list, 'F12', 'TEXTJOIN("、",TRUE,A2:A4)', items.slice(0, 3).map((i) => i.name).join('、')],
  [list, 'F13', 'XLOOKUP("JR Pass",A2:A8,F2:F8)', 15000],
  [list, 'F14', 'NETWORKDAYS(E2,E8)', 6],
];
for (let i = 0; i < DAYS; i++) {
  const d = day(i).getTime();
  const total = items.filter((it) => it.date.getTime() === d).reduce((a, b) => a + b.cost, 0);
  const col = String.fromCharCode(66 + i);
  formulas.push([plan, `${col}22`, `SUMIF(清單!$E$2:$E$8,${col}$1,清單!$F$2:$F$8)`, total]);
}
for (const [ws, addr, formula, result] of formulas) ws.getCell(addr).value = { formula, result } as ExcelJS.CellFormulaValue;

await wb.xlsx.writeFile(OUT);
console.log('wrote', OUT, 'formulas', formulas.length);
