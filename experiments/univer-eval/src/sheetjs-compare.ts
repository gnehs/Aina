import { readFileSync, writeFileSync } from 'node:fs';
import * as XLSX from 'xlsx';

const root = new URL('..', import.meta.url).pathname;
const wb = XLSX.read(readFileSync(`${root}fixtures/trip.xlsx`), { cellStyles: true, cellNF: true, cellDates: false });
const plan = wb.Sheets['行程']!;
const list = wb.Sheets['清單']!;
const report = {
  version: XLSX.version,
  merges: (plan['!merges'] ?? []).map((m) => XLSX.utils.encode_range(m)),
  note: plan['C10']?.c?.map((c) => c.t),
  formula: list['F9']?.f,
  cachedZero: plan['I22'],
  leadingZero: list['D2'],
  date: list['E2'],
  fillB4: (plan['B4'] as { s?: unknown })?.s,
  fontColorB4: 'not exposed by CE reader',
  border: 'not exposed by CE reader',
  freeze: (wb.Workbook as { Views?: unknown })?.Views ?? null,
  sheetView: (plan as { '!views'?: unknown })['!views'] ?? null,
  dataValidation: (list as { '!dataValidation'?: unknown })['!dataValidation'] ?? null,
  colWidths: plan['!cols']?.slice(0, 3),
  rowHeights: plan['!rows']?.slice(0, 3),
  richE12: plan['E12']?.r ? 'rich html kept' : plan['E12'],
  linkD12: plan['D12']?.l,
};
XLSX.writeFile(wb, `${root}out/roundtrip-sheetjs.xlsx`);
writeFileSync(`${root}out/sheetjs-read.json`, JSON.stringify(report, null, 1));
console.log(JSON.stringify(report, null, 1));
