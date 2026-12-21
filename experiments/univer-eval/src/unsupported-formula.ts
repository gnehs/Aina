import { createHeadlessUniver, loadAndRecalc } from './headless';

// Google Sheets exports keep functions Univer may not implement; the importer must detect them and keep the file value.
const formulas = ['GOOGLEFINANCE("TPE:2330")', 'IMPORTRANGE("x","A1")', 'LAMBDA(x,x+1)(2)', 'LET(a,2,a*3)', 'SPARKLINE(A1:A3)', 'ARRAYFORMULA(A1:A3*2)', 'REGEXMATCH("abc","b")', 'FILTER(A1:A3,A1:A3>1)', 'SUM(A1:A3)'];
const { api } = createHeadlessUniver();
const cellData: Record<number, Record<number, { v?: number; f?: string }>> = { 0: { 0: { v: 1 } }, 1: { 0: { v: 2 } }, 2: { 0: { v: 3 } } };
formulas.forEach((f, i) => { (cellData[i] ??= {})[2] = { f: `=${f}` }; });
const wb = await loadAndRecalc(api, { id: 'u', sheetOrder: ['s'], sheets: { s: { id: 's', name: 'S', cellData } } } as never);
const ws = wb.getActiveSheet();
const out = formulas.map((f, i) => ({ formula: f, value: ws.getRange(i, 2).getValue() }));
console.log(JSON.stringify(out, null, 1));
await Bun.write(new URL('../out/unsupported-formulas.json', import.meta.url).pathname, JSON.stringify(out, null, 1));
process.exit(0);
