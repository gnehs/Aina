import { LocaleType, Univer, mergeLocales, type IWorkbookData } from '@univerjs/core';
import sheetsZhTW from '@univerjs/sheets/locale/zh-TW';
import formulaZhTW from '@univerjs/sheets-formula/locale/zh-TW';
import dvZhTW from '@univerjs/sheets-data-validation/locale/zh-TW';
import noteZhTW from '@univerjs/sheets-note/locale/zh-TW';
import { FUniver } from '@univerjs/core/facade';
import { UniverFormulaEnginePlugin } from '@univerjs/engine-formula';
import { UniverSheetsPlugin } from '@univerjs/sheets';
import { UniverSheetsFormulaPlugin } from '@univerjs/sheets-formula';
import { UniverDataValidationPlugin } from '@univerjs/data-validation';
import { UniverSheetsDataValidationPlugin } from '@univerjs/sheets-data-validation';
import { UniverSheetsNotePlugin } from '@univerjs/sheets-note';
import '@univerjs/sheets/facade';
import '@univerjs/engine-formula/facade';
import '@univerjs/sheets-formula/facade';
import '@univerjs/sheets-data-validation/facade';
import '@univerjs/sheets-note/facade';

export function createHeadlessUniver() {
  const univer = new Univer({
    locale: LocaleType.ZH_TW,
    locales: { [LocaleType.ZH_TW]: mergeLocales(sheetsZhTW, formulaZhTW, dvZhTW, noteZhTW) },
  });
  univer.registerPlugin(UniverFormulaEnginePlugin);
  univer.registerPlugin(UniverSheetsPlugin);
  univer.registerPlugin(UniverSheetsFormulaPlugin);
  univer.registerPlugin(UniverDataValidationPlugin);
  univer.registerPlugin(UniverSheetsDataValidationPlugin);
  univer.registerPlugin(UniverSheetsNotePlugin);
  const api = FUniver.newAPI(univer);
  return { univer, api };
}

export async function loadAndRecalc(api: FUniver, data: Partial<IWorkbookData>) {
  const wb = api.createWorkbook(data);
  const formula = api.getFormula();
  const applied = formula.onCalculationResultApplied(10_000);
  formula.executeCalculation();
  await applied;
  return wb;
}
