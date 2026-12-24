import { said } from './said'

/** In a browser, what imports ../text.ts or the server's text-programs.ts gets these (web/languages.ts). */
export const { text, fileNameWords } = said()
