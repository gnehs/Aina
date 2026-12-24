import core from '@univerjs/preset-sheets-core/locales/zh-CN'
import validation from '@univerjs/preset-sheets-data-validation/locales/zh-CN'
import note from '@univerjs/preset-sheets-note/locales/zh-CN'
import { mergeLocales } from '@univerjs/presets'

export default mergeLocales(core, validation, note)
