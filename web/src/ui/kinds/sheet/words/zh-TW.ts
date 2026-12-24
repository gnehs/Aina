import core from '@univerjs/preset-sheets-core/locales/zh-TW'
import validation from '@univerjs/preset-sheets-data-validation/locales/zh-TW'
import note from '@univerjs/preset-sheets-note/locales/zh-TW'
import { mergeLocales } from '@univerjs/presets'

export default mergeLocales(core, validation, note)
