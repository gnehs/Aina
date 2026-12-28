import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { appPage } from '../adapters/pages'
import { languages } from '../core/languages'
import { inLanguage } from '../core/speaking'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { build } from './build'
import type { BundleResult } from './bundle'
import { createPackageStore } from './packages/store'
import { templateFor } from './template'
import { dashboardExample, uiCatalog, uiDeclaration, uiEntries } from './ui-guide'

const root = 'apps/trip'
const packages = createPackageStore({
  dir: tempDir('aina-packages'),
  npm: () => Promise.reject(new Error('nothing here asks npm')),
})('prj')
const make = (code: string): Promise<BundleResult> =>
  build('user:a', { root, files: [{ path: `${root}/src/main.tsx`, encoding: 'utf8', content: code }] }, null, packages)
const parts = (r: BundleResult) => {
  if (!r.ok) throw new Error(JSON.stringify(r.issues))
  const text = (ext: string) =>
    r.files
      .filter((f) => f.path.endsWith(ext))
      .map((f) => Buffer.from(f.base64, 'base64').toString('utf8'))
      .join('')
  return { js: text('.js'), css: text('.css') }
}
afterAll(cleanupTempDirs)

const ui = join(import.meta.dir, '../../../ui')
const names = uiEntries().map((e) => e.name)
const examplesNow = () => uiEntries().flatMap((e) => (e.example ? [e.example] : []))
/** Every example on one page, with nothing but what an agent would write around them. */
const everyExample = () => {
  const examples = examplesNow()
  const icons = [...new Set(examples.join().match(/<(\w+) \/>/g) ?? [])].map((t) => t.slice(1, -3))
  return `import { fileUrl, useRows } from '@aina/sdk'
import { ${names.join(', ')} } from '@aina/ui'
import { ${icons.filter((i) => !names.includes(i)).join(', ')} } from 'lucide-react'
import { createRoot } from 'react-dom/client'
const file = { id: 'fl_1', version: 1 }
export function All() {
  const { data } = useRows('nd_1')
  return <Stack>${examples.join('\n')}</Stack>
}
createRoot(document.body).render(<All />)
`
}

/**
 * About how many tokens a model reads, so that one limit is fair to every language: a kanji or a full-width sign is
 * one, a kana two thirds, and of anything else four characters are one. A public tokenizer (Qwen3's) made 0.7 to 0.9
 * tokens of a kanji and 0.65 of a kana in these catalogs, and its counts of them are within 8% of this.
 */
function tokensOf(words: string): number {
  const count = (signs: RegExp) => words.match(signs)?.length ?? 0
  const kana = count(/[\u3041-\u30ff]/g)
  const full = count(/[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/g)
  return full + (kana * 2) / 3 + (words.length - full - kana) / 4
}

/** The error a type answers with in place of `never`: a sentence, so its language is the reader's too. */
const wrongButton = /apps\/wrong\/src\/App\.tsx.*SegmentedControl.*FilterBar.*DateBar/

describe.each(languages)('in %s', (l) => {
  const inIt = (name: string, run: () => void | Promise<void>, timeout?: number) =>
    test(name, () => inLanguage(l, run), timeout)

  inIt('everything exported is described, and every whole component has a use and an example', () => {
    const listed = [...readFileSync(join(ui, 'src/index.ts'), 'utf8').matchAll(/export \{([^}]*)\}/g)].flatMap(
      ([, n]) => (n ?? '').split(',').flatMap((x) => x.trim() || []),
    )
    const entries = uiEntries()
    expect(entries.map((e) => e.name).toSorted()).toEqual(listed.toSorted())
    for (const e of entries.filter((e) => !e.use))
      expect(examplesNow().join('\n')).toMatch(new RegExp(`${e.name}|Menu`))
  })

  inIt('the catalog can be read in one go, and says how an app sets its language', () => {
    // The 7,000 characters it was held to (docs/decisions/58) were this many tokens of the Chinese one.
    expect(tokensOf(uiCatalog())).toBeLessThan(3_000)
    for (const told of [uiCatalog(), uiDeclaration()]) expect(told).toContain('document.documentElement.lang = ')
  })

  inIt(
    'the examples and the starting page build, and pass the type check a new repo comes with',
    async () => {
      expect((await make(everyExample())).ok).toBe(true)
      const dir = tempDir('aina-ui-repo')
      const repo = [
        ...templateFor(['trip'], true),
        { path: 'apps/every/src/main.tsx', content: everyExample() },
        { path: 'apps/budget/src/main.tsx', content: dashboardExample() },
        {
          path: 'apps/wrong/src/main.tsx',
          content: 'import { Button } from \'@aina/ui\'\nexport const x = <Button kind="a" />\n',
        },
        {
          path: 'apps/wrong/src/App.tsx',
          content: `import { Button, type ButtonProps } from '@aina/ui'
export const Wide = (props: ButtonProps) => <Button wide {...props} />
export const Tab = ({ on }: { on: boolean }) => <Button variant={on ? 'primary' : 'subtle'}>今天</Button>
`,
        },
      ]
      for (const f of repo) await Bun.write(join(dir, f.path), f.content)
      symlinkSync(join(ui, 'node_modules'), join(dir, 'node_modules'))
      const tsc = Bun.spawn([process.execPath, 'x', 'tsc', '-p', dir], { cwd: join(ui, '..'), stdout: 'pipe' })
      const said = await new Response(tsc.stdout).text()
      // The two mistakes put there on purpose are all it finds, and it says what to use for the second.
      expect(
        said
          .trim()
          .split('\n')
          .filter((line) => line.includes('error TS')),
      ).toHaveLength(2)
      expect(said).toContain('apps/wrong/src/main.tsx')
      expect(said).toMatch(wrongButton)
    },
    30_000,
  )
})

describe('an app carries only what it uses', () => {
  const draw = (code: string) => `import { createRoot } from 'react-dom/client'\n${code}`

  test('one button brings no dialog, chart or their styles', async () => {
    const plain = parts(await make(draw('createRoot(document.body).render(<b />)')))
    const button = parts(
      await make(draw("import { Button } from '@aina/ui'\ncreateRoot(document.body).render(<Button>好</Button>)")),
    )
    expect(button.css).toContain('.aina-button')
    expect(button.css).not.toMatch(/\.aina-(dialog-title|chart|table)/)
    expect(button.js.length - plain.js.length).toBeLessThan(8_000)
  })

  test('an icon brings itself and not the other thousands', async () => {
    const plain = parts(await make(draw('createRoot(document.body).render(<b />)')))
    const icon = parts(
      await make(draw("import { Plus } from 'lucide-react'\ncreateRoot(document.body).render(<Plus />)")),
    )
    expect(icon.js.length - plain.js.length).toBeLessThan(4_000)
  })

  test('a name that does not exist is an error that says which do, and not where the platform is', async () => {
    const r = await make(
      "import { TrashCan } from 'lucide-react'\nimport { Modal } from '@aina/ui'\nconsole.log(TrashCan, Modal)",
    )
    if (r.ok) throw new Error('built, but should not have')
    const said = r.issues.map((i) => i.message)
    expect(said[0]).toStartWith('lucide-react 沒有 TrashCan。可以用：Trash、')
    expect(said[1]).toStartWith('@aina/ui 沒有 Modal。')
    expect(said[1]).toContain('Dialog、')
    expect(JSON.stringify(r)).not.toContain(join(ui, 'src'))
  })
})

test('the page tells @ui-sdk/react to add its styles in a way the policy allows', () => {
  expect(
    appPage({ title: '旅行', styles: [], scripts: [], nonce: null, shared: null, look: null, meta: {} }),
  ).toContain('<meta property="csp-nonce">')
})
