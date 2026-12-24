import core from '@univerjs/preset-sheets-core/locales/ja-JP'
import validation from '@univerjs/preset-sheets-data-validation/locales/ja-JP'
import note from '@univerjs/preset-sheets-note/locales/ja-JP'
import { mergeLocales } from '@univerjs/presets'

export default mergeLocales(core, validation, note)
