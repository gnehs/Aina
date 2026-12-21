import { createUniver, LocaleType, mergeLocales } from '@univerjs/presets';
import { UniverMobileUIPlugin, UniverSheetsCorePreset, UniverSheetsMobileUIPlugin, UniverSheetsUIPlugin, UniverUIPlugin, type IPresetPlugin } from '@univerjs/preset-sheets-core';
import coreZhTW from '@univerjs/preset-sheets-core/locales/zh-TW';
import { UniverSheetsDataValidationPreset } from '@univerjs/preset-sheets-data-validation';
import dvZhTW from '@univerjs/preset-sheets-data-validation/locales/zh-TW';
import { UniverSheetsNotePreset } from '@univerjs/preset-sheets-note';
import noteZhTW from '@univerjs/preset-sheets-note/locales/zh-TW';
import '@univerjs/preset-sheets-core/lib/index.css';
import '@univerjs/preset-sheets-data-validation/lib/index.css';
import '@univerjs/preset-sheets-note/lib/index.css';

const params = new URLSearchParams(location.search);
const render = params.has('render');
const core = UniverSheetsCorePreset(render
  ? { container: 'app', header: false, toolbar: false, footer: false, formulaBar: false, contextMenu: false }
  : { container: 'app' });
// The preset only wires the desktop workbench; the OSS packages also ship a mobile workbench.
if (params.has('mobile')) {
  const swap = new Map<unknown, unknown>([[UniverUIPlugin, UniverMobileUIPlugin], [UniverSheetsUIPlugin, UniverSheetsMobileUIPlugin]]);
  core.plugins = core.plugins.map((p) => (Array.isArray(p) ? [swap.get(p[0]) ?? p[0], p[1]] : swap.get(p) ?? p) as IPresetPlugin);
}
const { univerAPI } = createUniver({
  locale: LocaleType.ZH_TW,
  locales: { [LocaleType.ZH_TW]: mergeLocales(coreZhTW, dvZhTW, noteZhTW) },
  presets: [core, UniverSheetsDataValidationPreset(), UniverSheetsNotePreset()],
});

const commands: Array<{ id: string; type: number; params: unknown }> = [];
univerAPI.addEvent(univerAPI.Event.CommandExecuted, (e) => {
  let params: unknown;
  try { params = JSON.parse(JSON.stringify(e.params ?? null)); } catch { params = '[unserializable]'; }
  commands.push({ id: e.id, type: e.type, params });
});

const snapshot = await (await fetch(params.get('wb') ?? '/workbook.json')).json();
const hideChrome = () => {
  const ws = univerAPI.getActiveWorkbook()!.getActiveSheet();
  ws.setRowHeaderWidth(0);
  ws.setColumnHeaderHeight(0);
  univerAPI.getActiveWorkbook()!.disableSelection();
};
univerAPI.createWorkbook(snapshot);
if (render) hideChrome();
// Swap in another cropped range without reloading the page (warm screenshot path).
const showSnapshot = async (url: string) => {
  const old = univerAPI.getActiveWorkbook()!.getId();
  univerAPI.createWorkbook(await (await fetch(url)).json());
  univerAPI.disposeUnit(old);
  hideChrome();
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
};
// getCellRect is relative to the sheet canvas; tests need page coordinates.
const pageRect = (range: { getCellRect(): DOMRect }) => {
  const canvas = [...document.querySelectorAll('canvas')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]!;
  const c = canvas.getBoundingClientRect();
  const r = range.getCellRect();
  return { left: r.left + c.left, top: r.top + c.top, right: r.right + c.left, bottom: r.bottom + c.top, width: r.width, height: r.height };
};
Object.assign(window, { univerAPI, commands, pageRect, showSnapshot, ready: true });
