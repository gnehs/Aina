import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium, devices, type Page } from 'playwright';
import { server } from '../web/server';

const root = new URL('..', import.meta.url).pathname;
const shots = `${root}out/shots`;
mkdirSync(shots, { recursive: true });
const results: Record<string, unknown> = {};
const record = (k: string, v: unknown) => { results[k] = v; console.log(k, JSON.stringify(v)); };

const browser = await chromium.launch({ headless: true });

async function open(page: Page, query = '') {
  await page.goto(server.url.href + query);
  await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready === true, null, { timeout: 30_000 });
  await page.waitForTimeout(800);
}

const inPage = <T>(page: Page, fn: string) => page.evaluate(`(async () => { const api = window.univerAPI; ${fn} })()`) as Promise<T>;

const desktop = await browser.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 });
await desktop.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: server.url.origin });
const page = await desktop.newPage();
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(String(e)));
await open(page);
await page.screenshot({ path: `${shots}/desktop-plan.png` });

record('features.fromSnapshot', await inPage(page, `
  const wb = api.getActiveWorkbook();
  const plan = wb.getSheetByName('行程');
  const list = wb.getSheetByName('清單');
  const b4 = plan.getRange('B4');
  return {
    sheets: wb.getSheets().map((s) => s.getSheetName()),
    merges: plan.getMergedRanges().map((r) => r.getA1Notation()),
    freezePlan: plan.getFreeze(),
    b4: { bg: b4.getBackground(), wrap: b4.getWrap(), h: b4.getHorizontalAlignment(), v: b4.getVerticalAlignment(), value: b4.getValue(), fontColor: b4.getFontColor?.() },
    colWidthB: plan.getColumnWidth(1), rowHeight2: plan.getRowHeight(1),
    noteC10: plan.getRange('C10').getNote(),
    dvB2: list.getRange('B2').getDataValidation()?.getCriteriaType(),
    dvC2: list.getRange('C2').getDataValidation()?.getCriteriaType(),
    formulaF9: [list.getRange('F9').getFormula(), list.getRange('F9').getValue()],
  };
`));

async function selectCell(p: Page, sheet: string, a1: string) {
  await inPage(p, `const ws = api.getActiveWorkbook().getSheetByName('${sheet}'); api.getActiveWorkbook().setActiveSheet(ws); ws.getRange('${a1}').activate();`);
  await p.waitForTimeout(200);
}
async function cellCenter(p: Page, sheet: string, a1: string) {
  return inPage<{ x: number; y: number; w: number; h: number; right: number; bottom: number }>(p, `
    const ws = api.getActiveWorkbook().getSheetByName('${sheet}');
    const r = pageRect(ws.getRange('${a1}'));
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, right: r.right, bottom: r.bottom };
  `);
}

await selectCell(page, '清單', 'H2');
await page.keyboard.type('=SUM(F2:F3)');
await page.keyboard.press('Enter');
await page.waitForTimeout(500);
record('formula.typed', await inPage(page, `const r = api.getActiveWorkbook().getSheetByName('清單').getRange('H2'); return [r.getFormula(), r.getValue()];`));

await selectCell(page, '清單', 'A1');
const cb = await cellCenter(page, '清單', 'B4');
const beforeCb = await inPage(page, `return api.getActiveWorkbook().getSheetByName('清單').getRange('B4').getValue();`);
await page.mouse.click(cb.x, cb.y);
await page.waitForTimeout(400);
record('checkbox.click', { before: beforeCb, after: await inPage(page, `return api.getActiveWorkbook().getSheetByName('清單').getRange('B4').getValue();`) });
await page.screenshot({ path: `${shots}/desktop-list-checkbox.png` });

const dd = await cellCenter(page, '清單', 'C3');
await page.mouse.dblclick(dd.x, dd.y);
await page.waitForTimeout(600);
await page.screenshot({ path: `${shots}/desktop-list-dropdown.png` });
const option = page.getByText('餐飲', { exact: true }).last();
const optionVisible = await option.isVisible().catch(() => false);
if (optionVisible) await option.click();
await page.waitForTimeout(400);
await page.keyboard.press('Escape');
record('dropdown.pick', { optionVisible, value: await inPage(page, `return api.getActiveWorkbook().getSheetByName('清單').getRange('C3').getValue();`) });

await inPage(page, `const ws = api.getActiveWorkbook().getSheetByName('清單'); ws.getRange('I2').setValue(1); ws.getRange('I3').setValue(2); ws.getRange('I2:I3').activate();`);
await page.waitForTimeout(300);
const i3 = await cellCenter(page, '清單', 'I3');
const i6 = await cellCenter(page, '清單', 'I6');
const handle = { x: i3.right - 1, y: i3.bottom - 1 };
await page.mouse.move(handle.x, handle.y);
await page.mouse.down();
await page.mouse.move(handle.x, i6.y, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(500);
record('fill.drag', await inPage(page, `const ws = api.getActiveWorkbook().getSheetByName('清單'); return ['I2','I3','I4','I5','I6'].map((a) => ws.getRange(a).getValue());`));

await selectCell(page, '行程', 'B4');
await page.keyboard.press('ControlOrMeta+C');
await page.waitForTimeout(400);
const copied = await page.evaluate(async () => {
  const items = await navigator.clipboard.read();
  const html = items[0]?.types.includes('text/html') ? await (await items[0]!.getType('text/html')).text() : '';
  return { types: items[0]?.types, htmlHead: html.slice(0, 600), hasRowspan: /rowspan/i.test(html), hasBg: /background/i.test(html), hasBr: /<br/i.test(html) };
});
record('copy.toClipboard', copied);
await selectCell(page, '行程', 'D14');
await page.keyboard.press('ControlOrMeta+V');
await page.waitForTimeout(800);
record('paste.internal', await inPage(page, `const ws = api.getActiveWorkbook().getSheetByName('行程'); const r = ws.getRange('D14'); return { merges: ws.getMergedRanges().map((m) => m.getA1Notation()).filter((a) => a.startsWith('D14')), bg: r.getBackground(), value: r.getValue() };`));

// External HTML in the shape Google Sheets and Excel put on the clipboard.
const googleHtml = `<meta charset="utf-8"><google-sheets-html-origin><style type="text/css"><!--td {border: 1px solid #cccccc;}br {mso-data-placement:same-cell;}--></style><table xmlns="http://www.w3.org/1999/xhtml" cellspacing="0" cellpadding="0" dir="ltr" border="1" style="table-layout:fixed;font-size:10pt;font-family:Arial;width:0px;border-collapse:collapse;border:none" data-sheets-root="1" data-sheets-baot="1"><colgroup><col width="120"/><col width="120"/></colgroup><tbody><tr style="height:21px;"><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:middle;background-color:#f4cccc;color:#990000;text-align:center;" rowspan="3" data-sheets-value="{&quot;1&quot;:2,&quot;2&quot;:&quot;新幹線 のぞみ 23\\n9:00 東京→京都\\n7 號車 12A&quot;}">新幹線 のぞみ 23<br>9:00 東京→京都<br>7 號車 12A</td><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;background-color:#d9ead3;" colspan="1">午餐</td></tr><tr style="height:21px;"><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;">二條城</td></tr><tr style="height:21px;"><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;"></td></tr></tbody></table>`;
const excelHtml = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40"><head><meta http-equiv=Content-Type content="text/html; charset=utf-8"><meta name=ProgId content=Excel.Sheet><style><!--table{mso-displayed-decimal-separator:"\\.";}.xl65{color:#1F4E79;text-align:center;vertical-align:middle;background:#CFE2F3;mso-pattern:black none;white-space:normal;border:.5pt solid windowtext;}.xl66{background:#FFF2CC;mso-pattern:black none;white-space:normal;}--></style></head><body link="#0563C1" vlink="#954F72"><table border=0 cellpadding=0 cellspacing=0 width=256 style='border-collapse:collapse;width:192pt'><col width=128 span=2 style='width:96pt'><tr height=21 style='height:16.0pt'><!--StartFragment--><td rowspan=2 height=42 class=xl65 width=128 style='height:32.0pt;width:96pt'>JR 特急 はるか<br style='mso-data-placement:same-cell'>關西機場→京都</td><td colspan=1 class=xl66 width=128 style='width:96pt'>京都 町家</td></tr><tr height=21 style='height:16.0pt'><td height=21 class=xl66 style='height:16.0pt'>check-in 15:00</td><!--EndFragment--></tr></table></body></html>`;

async function pasteExternal(name: string, html: string, target: string) {
  await page.evaluate(async (h) => {
    const text = h.replace(/<br[^>]*>/g, '\n').replace(/<[^>]+>/g, '');
    await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([h], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
  }, html);
  await selectCell(page, '行程', target);
  await page.keyboard.press('ControlOrMeta+V');
  await page.waitForTimeout(900);
  const r = await inPage(page, `
    const ws = api.getActiveWorkbook().getSheetByName('行程');
    const t = ws.getRange('${target}');
    const right = ws.getRange(t.getRow(), t.getColumn() + 1);
    return {
      merges: ws.getMergedRanges().map((m) => m.getA1Notation()).filter((a) => a.startsWith('${target}')),
      bg: t.getBackground(), fontColor: t.getFontColor?.(), wrap: t.getWrap(), h: t.getHorizontalAlignment(),
      value: t.getValue(), hasLineBreak: String(t.getDisplayValue?.() ?? t.getValue()).includes('\\n') || JSON.stringify(t.getCellData()).includes('\\\\r'),
      rightValue: right.getValue(), rightBg: right.getBackground(),
      raw: t.getCellData(),
    };
  `);
  record(`paste.${name}`, r);
  await page.screenshot({ path: `${shots}/paste-${name}.png` });
}
await pasteExternal('google', googleHtml, 'G4');
await pasteExternal('excel', excelHtml, 'I4');

record('copy.generateHTML', await inPage(page, `const h = api.getActiveWorkbook().getSheetByName('行程').getRange('B4:C8').generateHTML(); return { len: h.length, rowspan: /rowspan="?5/.test(h), bg: /background/i.test(h), br: /<br/i.test(h), head: h.slice(0, 300) };`));

// Range screenshot for screenshot_sheet: render a cropped snapshot with no chrome, then clip to the range.
const cropUrl = (sheet: string, range: string) => `/crop.json?sheet=${encodeURIComponent(sheet)}&range=${range}`;
async function clipOfSheet(p: Page) {
  return inPage<{ x: number; y: number; width: number; height: number }>(p, `
    const ws = api.getActiveWorkbook().getActiveSheet();
    const a = pageRect(ws.getRange(0, 0));
    const b = pageRect(ws.getRange(ws.getMaxRows() - 1, ws.getMaxColumns() - 1));
    return { x: a.left, y: a.top, width: b.right - a.left, height: b.bottom - a.top };
  `);
}
const coldStart = performance.now();
const shotCtx = await browser.newContext({ viewport: { width: 1600, height: 1200 }, deviceScaleFactor: 2 });
const shotPage = await shotCtx.newPage();
await shotPage.goto(`${server.url.href}?render=1&wb=${encodeURIComponent(cropUrl('行程', 'A1:F22'))}`);
await shotPage.waitForFunction(() => (window as unknown as { ready?: boolean }).ready === true);
await shotPage.waitForTimeout(300);
const coldClip = await clipOfSheet(shotPage);
await shotPage.screenshot({ path: `${shots}/range-行程-A1-F22.png`, clip: coldClip });
const coldMs = Math.round(performance.now() - coldStart);
const warm = [];
for (const [sheet, range] of [['行程', 'F1:K22'], ['清單', 'A1:G14'], ['行程', 'A1:K22']] as const) {
  const t = performance.now();
  await shotPage.evaluate((u) => (window as unknown as { showSnapshot(u: string): Promise<void> }).showSnapshot(u), cropUrl(sheet, range));
  const clip = await clipOfSheet(shotPage);
  const png = await shotPage.screenshot({ path: `${shots}/range-${sheet}-${range.replace(':', '-')}.png`, clip });
  warm.push({ sheet, range, clip, bytes: png.length, ms: Math.round(performance.now() - t) });
}
record('screenshot.range', { coldIncludingBrowserContextAndPageLoadMs: coldMs, coldClip, warm });
await shotCtx.close();

// Mobile: iPhone 13 emulation (touch, 390px wide), with the desktop workbench and with the OSS mobile workbench.
async function swipe(p: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Input.synthesizeScrollGesture', { x: from.x, y: from.y, xDistance: to.x - from.x, yDistance: to.y - from.y, gestureSourceType: 'touch', speed: 800 });
  await p.waitForTimeout(600);
}
const scrollState = (p: Page) => inPage<{ offsetX: number; offsetY: number; sheetViewStartRow: number; sheetViewStartColumn: number }>(p, `return api.getActiveWorkbook().getActiveSheet().getScrollState();`);

async function mobileRun(mode: 'desktop-workbench' | 'mobile-workbench') {
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const m = await ctx.newPage();
  m.on('pageerror', (e) => errors.push(`${mode}: ${e}`));
  await open(m, mode === 'mobile-workbench' ? '?mobile=1' : '');
  await m.screenshot({ path: `${shots}/${mode}-initial.png` });
  const vp = m.viewportSize()!;
  const frozen = await inPage<{ bottom: number; right: number; top: number; left: number }>(m, `return pageRect(api.getActiveWorkbook().getSheetByName('行程').getRange('A1'));`);
  const headerClip = { x: frozen.right + 1, y: frozen.top, width: vp.width - frozen.right - 12, height: frozen.bottom - frozen.top - 1 };
  const colClip = { x: frozen.left, y: frozen.bottom + 1, width: frozen.right - frozen.left - 1, height: Math.min(300, vp.height - frozen.bottom - 150) };

  const s0 = await scrollState(m);
  const headerBefore = await m.screenshot({ clip: headerClip });
  await swipe(m, { x: 250, y: 600 }, { x: 250, y: 300 });
  let sV = await scrollState(m);
  let verticalBy = 'touch swipe';
  if (sV.offsetY === s0.offsetY && sV.sheetViewStartRow === s0.sheetViewStartRow) {
    await m.mouse.move(250, 500); await m.mouse.wheel(0, 300); await m.waitForTimeout(500);
    sV = await scrollState(m); verticalBy = 'mouse wheel (touch swipe did not scroll)';
  }
  const headerAfterV = await m.screenshot({ clip: headerClip });
  const frozenRowA1 = await inPage(m, `const ws = api.getActiveWorkbook().getSheetByName('行程'); return [...ws.getVisibleRangesOfAllViewports().entries()].filter(([k]) => k === 'viewMainTop' || k === 'viewMain');`);
  await m.screenshot({ path: `${shots}/${mode}-after-vertical-scroll.png` });

  const colBefore = await m.screenshot({ clip: colClip });
  await swipe(m, { x: 330, y: 450 }, { x: 100, y: 450 });
  let sH = await scrollState(m);
  let horizontalBy = 'touch swipe';
  if (sH.offsetX === sV.offsetX && sH.sheetViewStartColumn === sV.sheetViewStartColumn) {
    await m.mouse.move(250, 500); await m.mouse.wheel(300, 0); await m.waitForTimeout(500);
    sH = await scrollState(m); horizontalBy = 'mouse wheel (touch swipe did not scroll)';
  }
  const colAfterH = await m.screenshot({ clip: colClip });
  await m.screenshot({ path: `${shots}/${mode}-after-horizontal-scroll.png` });
  const viewports = await inPage(m, `return Object.fromEntries([...api.getActiveWorkbook().getActiveSheet().getVisibleRangesOfAllViewports().entries()].filter(([k]) => ['viewMain', 'viewMainTop', 'viewMainLeft', 'viewMainLeftTop'].includes(k)));`);

  // getCellRect ignores scroll, so return to the top-left before picking a cell to tap.
  await inPage(m, `api.getActiveWorkbook().getActiveSheet().scrollToCell(0, 0);`);
  await m.waitForTimeout(400);
  const target = await inPage<{ x: number; y: number; a1: string }>(m, `
    const ws = api.getActiveWorkbook().getActiveSheet();
    const r = ws.getRange('C6');
    const c = pageRect(r);
    return { x: c.left + c.width / 2, y: c.top + c.height / 2, a1: r.getA1Notation() };
  `);
  // synthesizeTapGesture goes through Chrome's gesture pipeline like a real finger; touchscreen.tap does not.
  const cdp = await ctx.newCDPSession(m);
  const tapErrors: string[] = [];
  const tap = async (tapCount: number) => {
    await cdp.send('Input.synthesizeTapGesture', { x: target.x, y: target.y, tapCount, gestureSourceType: 'touch' }).catch((e) => tapErrors.push(String(e).split('\n')[0]!));
    await m.waitForTimeout(700);
  };
  await tap(1);
  const selectedAfterTap = await inPage(m, `return api.getActiveWorkbook().getActiveRange()?.getA1Notation();`);
  await tap(2);
  let editing = await inPage<boolean>(m, `return api.getActiveWorkbook().isCellEditing();`);
  let editBy = 'double tap';
  if (!editing) {
    await tap(1);
    editing = await inPage<boolean>(m, `return api.getActiveWorkbook().isCellEditing();`);
    editBy = 'tap on selected cell';
  }
  await m.screenshot({ path: `${shots}/${mode}-editing.png` });
  if (editing) {
    await m.keyboard.type('手機輸入');
    await m.keyboard.press('Enter');
    await m.waitForTimeout(500);
  }
  record(`mobile.${mode}`, {
    viewport: vp, scroll: { s0, sV, sH, verticalBy, horizontalBy }, viewports, frozenRowA1,
    dateRowPixelsUnchangedAfterVerticalScroll: headerBefore.equals(headerAfterV),
    timeColumnPixelsUnchangedAfterHorizontalScroll: colBefore.equals(colAfterH),
    edit: { target: target.a1, tapPoint: { x: Math.round(target.x), y: Math.round(target.y) }, tapErrors, selectedAfterTap, editing, editBy, value: await inPage(m, `return api.getActiveWorkbook().getActiveSheet().getRange('${target.a1}').getValue();`) },
  });
  await m.screenshot({ path: `${shots}/${mode}-after-edit.png` });
  await ctx.close();
}
await mobileRun('desktop-workbench');
await mobileRun('mobile-workbench');

const commandLog = await page.evaluate(() => (window as unknown as { commands: Array<{ id: string; type: number }> }).commands);
const byId: Record<string, number> = {};
for (const c of commandLog) byId[`${c.type}:${c.id}`] = (byId[`${c.type}:${c.id}`] ?? 0) + 1;
record('commands.seenByType', byId);
writeFileSync(`${root}out/command-log.json`, JSON.stringify(commandLog, null, 1));
record('pageErrors', errors);

writeFileSync(`${root}out/browser-report.json`, JSON.stringify(results, null, 1));
await browser.close();
server.stop(true);
process.exit(0);
