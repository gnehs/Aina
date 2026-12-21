import {
  BooleanNumber, BorderStyleTypes, CellValueType, CustomRangeType, HorizontalAlign, VerticalAlign, WrapStrategy,
  type ICellData, type IDocumentData, type IStyleData, type IWorkbookData, type IWorksheetData,
} from '@univerjs/core';
import type { FUniver, FWorkbook } from '@univerjs/core/facade';
import { a1, groupValidations, rangeA1, styleId, type CellRow, type RichRun, type Style, type ValidationRule, type Workbook } from './model';

const H = { left: HorizontalAlign.LEFT, center: HorizontalAlign.CENTER, right: HorizontalAlign.RIGHT } as const;
const V = { top: VerticalAlign.TOP, middle: VerticalAlign.MIDDLE, bottom: VerticalAlign.BOTTOM } as const;
const BS = { thin: BorderStyleTypes.THIN, medium: BorderStyleTypes.MEDIUM, thick: BorderStyleTypes.THICK, dashed: BorderStyleTypes.DASHED, dotted: BorderStyleTypes.DOTTED, double: BorderStyleTypes.DOUBLE } as const;
const invert = <K extends string, T extends number>(o: Record<K, T>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k])) as Record<number, K>;
const Hr = invert(H); const Vr = invert(V); const BSr = invert(BS);
const rgb = (hex?: string) => (hex ? { rgb: `#${hex}` } : undefined);
const hex = (c?: { rgb?: string | null } | null) => c?.rgb?.replace('#', '').toUpperCase() || undefined;

function toUniverStyle(s: Style): IStyleData {
  const out: IStyleData = {};
  if (s.bg) out.bg = rgb(s.bg);
  if (s.fg) out.cl = rgb(s.fg);
  if (s.bold) out.bl = BooleanNumber.TRUE;
  if (s.italic) out.it = BooleanNumber.TRUE;
  if (s.h) out.ht = H[s.h];
  if (s.v) out.vt = V[s.v];
  if (s.wrap) out.tb = WrapStrategy.WRAP;
  if (s.numFmt) out.n = { pattern: s.numFmt };
  if (s.border) {
    out.bd = {};
    for (const side of ['t', 'r', 'b', 'l'] as const) {
      const b = s.border[side];
      if (b) out.bd[side] = { s: BS[b.style], cl: rgb(b.color ?? '000000')! };
    }
  }
  return out;
}

function fromUniverStyle(u: IStyleData): Style {
  const s: Style = {};
  if (hex(u.bg)) s.bg = hex(u.bg);
  if (hex(u.cl)) s.fg = hex(u.cl);
  if (u.bl) s.bold = true;
  if (u.it) s.italic = true;
  if (u.ht && Hr[u.ht]) s.h = Hr[u.ht];
  if (u.vt && Vr[u.vt]) s.v = Vr[u.vt];
  if (u.tb === WrapStrategy.WRAP) s.wrap = true;
  if (u.n?.pattern) s.numFmt = u.n.pattern;
  if (u.bd) {
    const border: NonNullable<Style['border']> = {};
    for (const side of ['t', 'r', 'b', 'l'] as const) {
      const b = u.bd[side];
      if (b && b.s && BSr[b.s]) border[side] = { style: BSr[b.s]!, color: hex(b.cl) };
    }
    if (Object.keys(border).length) s.border = border;
  }
  return s;
}

/** Univer stores in-cell line breaks as '\r' paragraph marks, and the stream must end with '\r\n'. */
function toDoc(runs: RichRun[], id: string): IDocumentData {
  let stream = '';
  const textRuns: NonNullable<IDocumentData['body']>['textRuns'] = [];
  const customRanges: NonNullable<IDocumentData['body']>['customRanges'] = [];
  for (const r of runs) {
    const text = r.text.replace(/\n/g, '\r');
    const st = stream.length;
    stream += text;
    const ts: IStyleData = {};
    if (r.bold) ts.bl = BooleanNumber.TRUE;
    if (r.italic) ts.it = BooleanNumber.TRUE;
    if (r.color) ts.cl = rgb(r.color);
    textRuns.push({ st, ed: stream.length, ts });
    if (r.link) customRanges.push({ rangeId: `${id}-${st}`, rangeType: CustomRangeType.HYPERLINK, startIndex: st, endIndex: stream.length - 1, properties: { url: r.link } });
  }
  const paragraphs = [...stream].flatMap((ch, i) => (ch === '\r' ? [{ startIndex: i, paragraphId: `${id}-p${i}` }] : []));
  paragraphs.push({ startIndex: stream.length, paragraphId: `${id}-end` });
  return { id, documentStyle: {}, body: { dataStream: `${stream}\r\n`, textRuns, paragraphs, customRanges } };
}

function fromDoc(doc: IDocumentData): RichRun[] {
  const body = doc.body!;
  const stream = body.dataStream.replace(/\r\n$/, '');
  const runs: RichRun[] = [];
  for (const tr of body.textRuns ?? []) {
    const link = body.customRanges?.find((c) => c.rangeType === CustomRangeType.HYPERLINK && c.startIndex >= tr.st && c.endIndex < tr.ed);
    runs.push(JSON.parse(JSON.stringify({
      text: stream.slice(tr.st, tr.ed).replace(/\r/g, '\n'),
      bold: tr.ts?.bl ? true : undefined, italic: tr.ts?.it ? true : undefined, color: hex(tr.ts?.cl), link: link?.properties?.url,
    })));
  }
  return runs;
}

export function toUniver(wb: Workbook, unitId = 'wb'): Partial<IWorkbookData> {
  const styles: Record<string, IStyleData> = {};
  for (const [id, s] of Object.entries(wb.styles)) styles[id] = toUniverStyle(s);
  const sheets: Record<string, Partial<IWorksheetData>> = {};
  for (const sh of wb.sheets) {
    const cellData: Record<number, Record<number, ICellData>> = {};
    for (const c of wb.cells.filter((x) => x.sheetId === sh.id)) {
      const cd: ICellData = {};
      if (c.styleId) cd.s = c.styleId;
      if (c.formula) cd.f = `=${c.formula}`;
      if (c.rich) cd.p = toDoc(c.rich, `${sh.id}-${a1(c.row, c.col)}`);
      else if (c.link) cd.p = toDoc([{ text: String(c.value ?? ''), link: c.link }], `${sh.id}-${a1(c.row, c.col)}`);
      if (c.value !== null) {
        cd.v = typeof c.value === 'boolean' ? (c.value ? 1 : 0) : c.value;
        cd.t = typeof c.value === 'boolean' ? CellValueType.BOOLEAN
          : typeof c.value === 'number' ? CellValueType.NUMBER
          : c.forceText ? CellValueType.FORCE_STRING : CellValueType.STRING;
      }
      (cellData[c.row] ??= {})[c.col] = cd;
    }
    const rows = Math.max(100, ...wb.cells.filter((x) => x.sheetId === sh.id).map((x) => x.row + 20));
    sheets[sh.id] = {
      id: sh.id, name: sh.name, rowCount: rows, columnCount: 26,
      freeze: { xSplit: sh.freeze.cols, ySplit: sh.freeze.rows, startRow: sh.freeze.rows, startColumn: sh.freeze.cols },
      mergeData: sh.merges.map((m) => ({ startRow: m.r1, endRow: m.r2, startColumn: m.c1, endColumn: m.c2 })),
      columnData: Object.fromEntries(Object.entries(sh.colWidths).map(([c, w]) => [c, { w }])),
      rowData: Object.fromEntries(Object.entries(sh.rowHeights).map(([r, h]) => [r, { h }])),
      cellData,
    };
  }
  return { id: unitId, name: unitId, sheetOrder: [...wb.sheets].sort((a, b) => a.order - b.order).map((s) => s.id), styles, sheets };
}

/** Notes and data validations live in plugin resources; write them through the facade so the plugin owns the format. */
export function applySideTables(api: FUniver, fwb: FWorkbook, wb: Workbook) {
  for (const sh of wb.sheets) {
    const ws = fwb.getSheetBySheetId(sh.id)!;
    for (const n of sh.notes) ws.getRange(n.row, n.col).createOrUpdateNote({ note: n.text, width: 200, height: 80 });
    for (const { range, rule } of sh.validations) {
      const b = api.newDataValidation();
      const built = (rule.kind === 'checkbox' ? b.requireCheckbox() : b.requireValueInList(rule.values)).build();
      ws.getRange(rangeA1(range)).setDataValidation(built);
    }
  }
}

/** Univer 1.6 stores list options as a JSON array string; older snapshots used a comma list. */
const parseListFormula = (f: string): string[] => (f.startsWith('[') ? JSON.parse(f) : f.split(','));

export function fromUniverSnapshot(snap: IWorkbookData): Workbook {
  const wb: Workbook = { sheets: [], cells: [], styles: {} };
  const res = Object.fromEntries((snap.resources ?? []).map((r) => [r.name, r.data ? JSON.parse(r.data) : {}]));
  const notes = res.SHEET_NOTE_PLUGIN?.[snap.id] ?? res.SHEET_NOTE_PLUGIN ?? {};
  const dvs = res.SHEET_DATA_VALIDATION_PLUGIN ?? {};
  snap.sheetOrder.forEach((id, order) => {
    const s = snap.sheets[id]!;
    const ownStyle = (ref: ICellData['s']) => (typeof ref === 'string' ? snap.styles[ref] : ref) ?? undefined;
    for (const [r, row] of Object.entries(s.cellData ?? {})) {
      for (const [c, cd] of Object.entries(row as Record<string, ICellData>)) {
        const st = ownStyle(cd.s);
        const out: CellRow = { sheetId: id, row: Number(r), col: Number(c), value: null, styleId: st ? styleId(wb.styles, fromUniverStyle(st)) : undefined };
        if (cd.f) out.formula = cd.f.replace(/^=/, '');
        if (cd.v !== undefined && cd.v !== null) out.value = cd.t === CellValueType.BOOLEAN ? Boolean(cd.v) && cd.v !== 'FALSE' : cd.v;
        if (cd.t === CellValueType.FORCE_STRING) out.forceText = true;
        if (cd.p?.body) {
          const runs = fromDoc(cd.p);
          if (runs.length === 1 && runs[0]!.link && !runs[0]!.bold && !runs[0]!.italic) { out.link = runs[0]!.link; out.value = runs[0]!.text; }
          else if (runs.length) { out.rich = runs; out.value = runs.map((x) => x.text).join(''); }
        }
        if (out.value !== null || out.styleId || out.formula) wb.cells.push(JSON.parse(JSON.stringify(out)));
      }
    }
    const sheetNotes = notes[id] ?? {};
    const noteList: Workbook['sheets'][number]['notes'] = [];
    for (const [r, cols] of Object.entries(sheetNotes)) for (const [c, n] of Object.entries(cols as Record<string, { note: string }>)) noteList.push({ row: Number(r), col: Number(c), text: n.note });
    const rules: Array<{ row: number; col: number; rule: ValidationRule }> = [];
    for (const rule of (dvs[id] ?? []) as Array<{ type: string; formula1?: string; ranges: Array<{ startRow: number; endRow: number; startColumn: number; endColumn: number }> }>) {
      const parsed: ValidationRule | undefined = rule.type === 'checkbox' ? { kind: 'checkbox' } : rule.type === 'list' ? { kind: 'list', values: parseListFormula(rule.formula1 ?? '') } : undefined;
      if (!parsed) continue;
      for (const g of rule.ranges) for (let rr = g.startRow; rr <= g.endRow; rr++) for (let cc = g.startColumn; cc <= g.endColumn; cc++) rules.push({ row: rr, col: cc, rule: parsed });
    }
    wb.sheets.push({
      id, name: s.name!, order,
      freeze: { rows: s.freeze?.ySplit ?? 0, cols: s.freeze?.xSplit ?? 0 },
      colWidths: Object.fromEntries(Object.entries(s.columnData ?? {}).flatMap(([k, v]) => (v?.w ? [[Number(k), v.w]] : []))),
      rowHeights: Object.fromEntries(Object.entries(s.rowData ?? {}).flatMap(([k, v]) => (v?.h ? [[Number(k), v.h]] : []))),
      merges: (s.mergeData ?? []).map((m) => ({ r1: m.startRow, c1: m.startColumn, r2: m.endRow, c2: m.endColumn })),
      validations: groupValidations(rules),
      notes: noteList,
    });
  });
  return wb;
}
