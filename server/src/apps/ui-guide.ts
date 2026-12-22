import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { text } from '../core/text'

/**
 * What agents are told about @aina/ui, all of it read from the comments in ui/src/types.ts: the
 * declaration file each repo gets, and the short catalog that comes with every get_app.
 */
const ui = join(import.meta.dir, '..', '..', '..', 'ui')
const types = readFileSync(join(ui, 'src', 'types.ts'), 'utf8')
const uiPackage: { dependencies: { 'lucide-react': string } } = JSON.parse(
  readFileSync(join(ui, 'package.json'), 'utf8'),
)
export const lucideVersion = uiPackage.dependencies['lucide-react']

type Entry = { readonly name: string; readonly use: string | null; readonly example: string | null }

/** Every member of `Ui`, with the comment above it. */
export const uiEntries: readonly Entry[] = [
  ...(types.match(/export interface Ui \{([\s\S]*?)\n\}/)?.[1] ?? '').matchAll(
    /(?:\/\*\* ([^\n]*)\n\s+\* @example ([^\n]*) \*\/\n)?\s+(\w+)(?:<\w+[^(]*>)?\(/g,
  ),
].map(([, use, example, name = '']) => ({ name, use: use ?? null, example: example ?? null }))

export function uiDeclaration(): string {
  const body = types.slice(types.indexOf('*/') + 2).trim()
  const indented = body.replace(/^(?=.)/gm, '  ')
  const values = uiEntries.map(({ name }) => `  export const ${name}: Ui['${name}']`).join('\n')
  return `// 由 Aina 放進來，給編輯器和 tsc 用。改這個檔案不會改變元件。\ndeclare module '@aina/ui' {\n${indented}\n\n${values}\n}\n`
}

/** A whole page that works once its node ids are real. */
export const dashboardExample = readFileSync(join(ui, 'examples', 'budget.tsx'), 'utf8')

/** One line for each component. Those without a comment are parts, and shown in the example of the whole. */
export const uiCatalog = text.apps.uiCatalog(
  uiEntries.flatMap(({ name, use, example }) => (use && example ? [`- ${name}：${use} ${example}`] : [])).join('\n'),
  dashboardExample,
)
