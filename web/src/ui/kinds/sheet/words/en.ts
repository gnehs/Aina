import core from '@univerjs/preset-sheets-core/locales/en-US'
import validation from '@univerjs/preset-sheets-data-validation/locales/en-US'
import note from '@univerjs/preset-sheets-note/locales/en-US'
import { mergeLocales } from '@univerjs/presets'

export default mergeLocales(core, validation, note)
