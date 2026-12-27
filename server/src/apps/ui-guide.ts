import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { currentLanguage } from '../core/speaking'
import { text } from '../core/text'
import { document } from './documents'

/**
 * What agents are told about @aina/ui, all of it read from the comments in ui/src/types.ts: the
 * declaration file each repo gets, and the short catalog. The skill app-ui hands out both.
 */
const ui = join(import.meta.dir, '..', '..', '..', 'ui')
const typesNow = () => document(currentLanguage(), 'ui/src/types.ts')
const uiPackage: { dependencies: { 'lucide-react': string } } = JSON.parse(
  readFileSync(join(ui, 'package.json'), 'utf8'),
)
export const lucideVersion = uiPackage.dependencies['lucide-react']

type Entry = { readonly name: string; readonly use: string | null; readonly example: string | null }

/** Every member of `Ui`, with the comment above it, in the language of now. */
export const uiEntries = (): readonly Entry[] =>
  [
    ...(typesNow().match(/export interface Ui \{([\s\S]*?)\n\}/)?.[1] ?? '').matchAll(
      /(?:\/\*\* ([^\n]*)\n\s+\* @example ([^\n]*) \*\/\n)?\s+(\w+)(?:<\w+[^(]*>)?\(/g,
    ),
  ].map(([, use, example, name = '']) => ({ name, use: use ?? null, example: example ?? null }))

export function uiDeclaration(): string {
  const types = typesNow()
  const body = types.slice(types.indexOf('*/') + 2).trim()
  const indented = body.replace(/^(?=.)/gm, '  ')
  const values = uiEntries()
    .map(({ name }) => `  export const ${name}: Ui['${name}']`)
    .join('\n')
  return `// ${text.apps.files.ui}\ndeclare module '@aina/ui' {\n${indented}\n\n${values}\n}\n`
}

/** A whole page that works once its node ids are real. */
export const dashboardExample = () => document(currentLanguage(), 'ui/examples/budget.tsx')

/** A whole page with a map, for an app that declares `maps` in aina.json. */
export const mapExample = () => document(currentLanguage(), 'ui/examples/map.tsx')

/** What the comment above `Ui` says of all of them: the language they speak. */
const aboutAll = () => typesNow().match(/\/\*\* ([^\n]*) \*\/\nexport interface Ui \{/)?.[1] ?? ''

/** One line for each component. Those without a comment are parts, and shown in the example of the whole. */
export const uiCatalog = () =>
  text.apps.uiCatalog(
    [
      `${aboutAll()}\n`,
      ...uiEntries().flatMap(({ name, use, example }) =>
        use && example ? [`- ${text.joins.labelled(name, `${use} ${example}`)}`] : [],
      ),
    ].join('\n'),
  )
