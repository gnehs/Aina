import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import {
  groupValidations, parseRange, styleId,
  type Border, type CellRow, type RichRun, type Sheet, type Style, type ValidationRule, type Workbook,
} from './model';

const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
export const dateToSerial = (d: Date) => (d.getTime() - EXCEL_EPOCH_MS) / 86_400_000;
export const serialToDate = (n: number) => new Date(EXCEL_EPOCH_MS + n * 86_400_000);
const colCharsToPx = (w: number) => Math.round(w * 7 + 5);
const pxToColChars = (px: number) => Math.round(((px - 5) / 7) * 100) / 100;
const ptToPx = (pt: number) => Math.round((pt * 4) / 3);
const pxToPt = (px: number) => Math.round(px * 0.75 * 100) / 100;

/** What the reader saw but did not carry over. The spec requires listing it after import. */
export type Dropped = Array<{ sheet: string; where: string; what: string }>;

type Color = Partial<ExcelJS.Color> & { theme?: number; tint?: number; indexed?: number };
let palette: string[] = [];
let unresolved: string[] = [];

/** ECMA-376 18.8.3: theme index 0..3 swaps light/dark against the clrScheme order. */
function readPalette(themeXml: string | undefined) {
  if (!themeXml) return [];
  const scheme = /<a:clrScheme[^>]*>([\s\S]*?)<\/a:clrScheme>/.exec(themeXml)?.[1] ?? '';
  const colors = [...scheme.matchAll(/<a:(\w+)>\s*<a:(?:srgbClr val|sysClr[^>]*lastClr)="([0-9A-Fa-f]{6})"/g)].map((m) => m[2]!.toUpperCase());
  const [dk1, lt1, dk2, lt2, ...rest] = colors;
  return [lt1!, dk1!, lt2!, dk2!, ...rest];
}

function applyTint(hex: string, tint: number) {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b); const min = Math.min(r, g, b);
  let l = (max + min) / 2;
  const d = max - min;
  const sat = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  const c = (1 - Math.abs(2 * l - 1)) * sat; const x = c * (1 - Math.abs(((h % 6) + 6) % 2 - 1)); const m = l - c / 2;
  const [r1, g1, b1] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  return [r1, g1, b1].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

const argb = (c?: Color): string | undefined => {
  if (!c) return undefined;
  if (c.argb) return c.argb.slice(-6).toUpperCase();
  if (c.theme !== undefined && palette[c.theme]) return c.tint ? applyTint(palette[c.theme]!, c.tint) : palette[c.theme];
  if (c.theme !== undefined || c.indexed !== undefined) unresolved.push(JSON.stringify(c));
  return undefined;
};

/**
 * ExcelJS 4.4 finds comment parts by fixed file names (xl/commentsN.xml, xl/drawings/vmlDrawingN.vml)
 * instead of following .rels, and crashes on absolute rels targets. openpyxl writes both, validly.
 * Rename those parts to the names ExcelJS expects before loading.
 */
async function normalizeRels(buf: Uint8Array) {
  const zip = await JSZip.loadAsync(buf);
  let n = 0;
  for (const name of Object.keys(zip.files).filter((f) => /^xl\/worksheets\/_rels\/.*\.rels$/.test(f))) {
    let xml = await zip.file(name)!.async('string');
    xml = xml.replace(/<Relationship\b[^>]*>/g, (tag) => {
      const target = /Target="([^"]+)"/.exec(tag)?.[1];
      const kind = /relationships\/(comments|vmlDrawing)"/.exec(tag)?.[1];
      if (!target || !kind) return tag;
      const from = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\.\//, '')}`;
      n += kind === 'comments' ? 1 : 0;
      const to = kind === 'comments' ? `xl/comments${n}.xml` : `xl/drawings/vmlDrawing${n || 1}.vml`;
      if (from !== to && zip.file(from)) {
        zip.file(to, zip.file(from)!.async('uint8array'));
        zip.remove(from);
      }
      return tag.replace(/Target="[^"]+"/, `Target="../${to.slice(3)}"`);
    });
    zip.file(name, xml);
  }
  // ExcelJS reads comment text only from rich runs (<r><t>); a plain <text><t> comment comes back empty.
  for (const name of Object.keys(zip.files).filter((f) => /^xl\/comments\d+\.xml$/.test(f))) {
    const xml = await zip.file(name)!.async('string');
    zip.file(name, xml.replace(/<text>\s*(<t\b[^>]*>[\s\S]*?<\/t>)\s*<\/text>/g, '<text><r>$1</r></text>'));
  }
  return { buf: await zip.generateAsync({ type: 'nodebuffer' }), themeXml: await zip.file('xl/theme/theme1.xml')?.async('string') };
}
const toArgb = (hex?: string) => (hex ? { argb: `FF${hex}` } : undefined);

function readBorder(b?: Partial<ExcelJS.Border>): Border | undefined {
  if (!b?.style) return undefined;
  const style = (['thin', 'medium', 'thick', 'dashed', 'dotted', 'double'] as const).find((s) => s === b.style) ?? 'thin';
  return { style, color: argb(b.color) };
}

function readStyle(cell: ExcelJS.Cell, dropped: Dropped, sheet: string): Style {
  const s: Style = {};
  const fill = cell.fill as ExcelJS.FillPattern | undefined;
  if (fill?.type === 'pattern' && fill.pattern === 'solid') s.bg = argb(fill.fgColor);
  else if (fill && fill.type !== 'pattern') dropped.push({ sheet, where: cell.address, what: `fill ${fill.type}` });
  if (cell.font?.color) s.fg = argb(cell.font.color);
  if (cell.font?.bold) s.bold = true;
  if (cell.font?.italic) s.italic = true;
  const a = cell.alignment;
  if (a?.horizontal === 'left' || a?.horizontal === 'center' || a?.horizontal === 'right') s.h = a.horizontal;
  if (a?.vertical === 'top' || a?.vertical === 'bottom') s.v = a.vertical;
  if (a?.vertical === 'middle') s.v = 'middle';
  if (a?.wrapText) s.wrap = true;
  if (cell.numFmt && cell.numFmt !== 'General') s.numFmt = cell.numFmt;
  const bd = cell.border;
  if (bd) {
    const border = { t: readBorder(bd.top), r: readBorder(bd.right), b: readBorder(bd.bottom), l: readBorder(bd.left) };
    if (border.t || border.r || border.b || border.l) s.border = JSON.parse(JSON.stringify(border));
  }
  for (const k of Object.keys(s) as Array<keyof Style>) if (s[k] === undefined) delete s[k];
  return s;
}

function readRule(dv: ExcelJS.DataValidation): ValidationRule | undefined {
  if (dv.type !== 'list') return undefined;
  const f = dv.formulae?.[0];
  if (typeof f !== 'string' || !f.startsWith('"')) return undefined;
  const values = f.slice(1, -1).split(',');
  if (values.length === 2 && values[0]!.toUpperCase() === 'TRUE' && values[1]!.toUpperCase() === 'FALSE') return { kind: 'checkbox' };
  return { kind: 'list', values };
}

export async function readXlsx(path: string): Promise<{ wb: Workbook; dropped: Dropped }> {
  const { buf, themeXml } = await normalizeRels(new Uint8Array(await Bun.file(path).arrayBuffer()));
  palette = readPalette(themeXml);
  const x = new ExcelJS.Workbook();
  await x.xlsx.load(buf as unknown as ExcelJS.Buffer);
  const wb: Workbook = { sheets: [], cells: [], styles: {} };
  const dropped: Dropped = [];
  x.worksheets.forEach((ws, order) => {
    const id = `sheet${order + 1}`;
    const view = ws.views?.[0] as ExcelJS.WorksheetViewFrozen | undefined;
    const sheet: Sheet = {
      id, name: ws.name, order,
      freeze: view?.state === 'frozen' ? { rows: view.ySplit ?? 0, cols: view.xSplit ?? 0 } : { rows: 0, cols: 0 },
      colWidths: {}, rowHeights: {},
      merges: ((ws.model as { merges?: string[] }).merges ?? []).map(parseRange),
      validations: [], notes: [],
    };
    for (let c = 1; c <= ws.columnCount; c++) {
      const w = ws.getColumn(c).width;
      if (w) sheet.colWidths[c - 1] = colCharsToPx(w);
    }
    const dvs: Array<{ row: number; col: number; rule: ValidationRule }> = [];
    ws.eachRow({ includeEmpty: true }, (row, r) => {
      if (row.height) sheet.rowHeights[r - 1] = ptToPx(row.height);
      row.eachCell({ includeEmpty: false }, (cell, c) => {
        const at = { row: r - 1, col: c - 1 };
        if (cell.dataValidation) {
          const rule = readRule(cell.dataValidation);
          if (rule) dvs.push({ ...at, rule });
          else dropped.push({ sheet: ws.name, where: cell.address, what: `data validation ${cell.dataValidation.type}` });
        }
        if (cell.note) {
          const n = cell.note;
          sheet.notes.push({ ...at, text: typeof n === 'string' ? n : n.texts?.map((t) => t.text).join('') ?? '' });
        }
        if (cell.type === ExcelJS.ValueType.Merge) return;
        unresolved = [];
        const style = readStyle(cell, dropped, ws.name);
        for (const u of unresolved) dropped.push({ sheet: ws.name, where: cell.address, what: `colour ${u}` });
        const out: CellRow = { sheetId: id, ...at, value: null, styleId: styleId(wb.styles, style) };
        const v = cell.value;
        switch (cell.type) {
          case ExcelJS.ValueType.Null: break;
          case ExcelJS.ValueType.Number: out.value = v as number; break;
          case ExcelJS.ValueType.Boolean: out.value = v as boolean; break;
          case ExcelJS.ValueType.Date: out.value = dateToSerial(v as Date); break;
          case ExcelJS.ValueType.String:
          case ExcelJS.ValueType.SharedString:
            out.value = v as string;
            if (/^\d+$/.test(out.value) || style.numFmt === '@') out.forceText = true;
            if (/^\d{2,3}\/\d{1,2}\/\d{1,2}$/.test(out.value)) dropped.push({ sheet: ws.name, where: cell.address, what: '疑似民國年日期，保留為文字' });
            break;
          case ExcelJS.ValueType.Formula: {
            out.formula = cell.formula;
            const res = cell.result; // cell.value.result is missing when the cached value is 0
            out.value = res instanceof Date ? dateToSerial(res) : typeof res === 'object' && res !== null ? null : (res ?? null);
            break;
          }
          case ExcelJS.ValueType.Hyperlink: {
            const h = v as ExcelJS.CellHyperlinkValue;
            out.value = typeof h.text === 'string' ? h.text : String(h.text);
            out.link = h.hyperlink;
            break;
          }
          case ExcelJS.ValueType.RichText: {
            const runs = (v as ExcelJS.CellRichTextValue).richText;
            out.rich = runs.map((t): RichRun => JSON.parse(JSON.stringify({
              text: t.text, bold: t.font?.bold || undefined, italic: t.font?.italic || undefined, color: argb(t.font?.color),
            })));
            out.value = runs.map((t) => t.text).join('');
            break;
          }
          default:
            dropped.push({ sheet: ws.name, where: cell.address, what: `value type ${cell.type}` });
        }
        if (out.value !== null || out.styleId || out.formula) wb.cells.push(JSON.parse(JSON.stringify(out)));
      });
    });
    sheet.validations = groupValidations(dvs);
    const imgs = ws.getImages();
    if (imgs.length) dropped.push({ sheet: ws.name, where: '*', what: `${imgs.length} images` });
    if ((ws as unknown as { conditionalFormattings?: unknown[] }).conditionalFormattings?.length) {
      dropped.push({ sheet: ws.name, where: '*', what: 'conditional formatting' });
    }
    wb.sheets.push(sheet);
  });
  return { wb, dropped };
}

const toBorder = (b?: Border): Partial<ExcelJS.Border> | undefined => (b ? { style: b.style, color: toArgb(b.color) } : undefined);

export async function writeXlsx(wb: Workbook, path: string) {
  const x = new ExcelJS.Workbook();
  for (const sheet of [...wb.sheets].sort((a, b) => a.order - b.order)) {
    const ws = x.addWorksheet(sheet.name, {
      views: sheet.freeze.rows || sheet.freeze.cols ? [{ state: 'frozen', xSplit: sheet.freeze.cols, ySplit: sheet.freeze.rows }] : [],
    });
    for (const [c, px] of Object.entries(sheet.colWidths)) ws.getColumn(Number(c) + 1).width = pxToColChars(px);
    for (const [r, px] of Object.entries(sheet.rowHeights)) ws.getRow(Number(r) + 1).height = pxToPt(px);
    for (const cell of wb.cells.filter((c) => c.sheetId === sheet.id)) {
      const xc = ws.getCell(cell.row + 1, cell.col + 1);
      if (cell.formula) xc.value = { formula: cell.formula, result: cell.value ?? undefined } as ExcelJS.CellFormulaValue;
      else if (cell.rich) xc.value = { richText: cell.rich.map((r) => ({ text: r.text, font: { bold: r.bold, italic: r.italic, color: toArgb(r.color) } })) };
      else if (cell.link) xc.value = { text: String(cell.value ?? ''), hyperlink: cell.link };
      else if (typeof cell.value === 'number' && isDateFmt(wb.styles[cell.styleId ?? '']?.numFmt)) xc.value = serialToDate(cell.value);
      else xc.value = cell.value;
      const s = cell.styleId ? wb.styles[cell.styleId] : undefined;
      if (!s) continue;
      if (s.bg) xc.fill = { type: 'pattern', pattern: 'solid', fgColor: toArgb(s.bg)! };
      if (s.fg || s.bold || s.italic) xc.font = { color: toArgb(s.fg), bold: s.bold, italic: s.italic };
      if (s.h || s.v || s.wrap) xc.alignment = { horizontal: s.h, vertical: s.v, wrapText: s.wrap };
      if (s.numFmt) xc.numFmt = s.numFmt;
      if (s.border) xc.border = { top: toBorder(s.border.t), right: toBorder(s.border.r), bottom: toBorder(s.border.b), left: toBorder(s.border.l) };
    }
    for (const m of sheet.merges) ws.mergeCells(m.r1 + 1, m.c1 + 1, m.r2 + 1, m.c2 + 1);
    for (const n of sheet.notes) ws.getCell(n.row + 1, n.col + 1).note = n.text;
    for (const { range, rule } of sheet.validations) {
      const formulae = [rule.kind === 'checkbox' ? '"TRUE,FALSE"' : `"${rule.values.join(',')}"`];
      for (let r = range.r1; r <= range.r2; r++) for (let c = range.c1; c <= range.c2; c++) {
        ws.getCell(r + 1, c + 1).dataValidation = { type: 'list', allowBlank: true, formulae };
      }
    }
  }
  await x.xlsx.writeFile(path);
}

export const isDateFmt = (f?: string) => !!f && /(^|[^"\\])[ymd]/i.test(f.replace(/"[^"]*"/g, '')) && !/^[#0,.]+$/.test(f);
