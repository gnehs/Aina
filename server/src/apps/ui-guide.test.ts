import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { appPage } from '../adapters/pages'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { build } from './build'
import type { BundleResult } from './bundle'
import { createPackageStore } from './packages/store'
import { templateFor } from './template'
import { dashboardExample, uiCatalog, uiEntries } from './ui-guide'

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
const examples = uiEntries().flatMap((e) => (e.example ? [e.example] : []))
const icons = [...new Set(examples.join().match(/<(\w+) \/>/g) ?? [])].map((t) => t.slice(1, -3))
const names = uiEntries().map((e) => e.name)
/** Every example on one page, with nothing but what an agent would write around them. */
const everyExample = `import { fileUrl, useRows } from '@aina/sdk'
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

test('everything exported is described, and every whole component has a use and an example', () => {
  const listed = [...readFileSync(join(ui, 'src/index.ts'), 'utf8').matchAll(/export \{([^}]*)\}/g)].flatMap(([, n]) =>
    (n ?? '').split(',').flatMap((x) => x.trim() || []),
  )
  expect(names.toSorted()).toEqual(listed.toSorted())
  for (const e of uiEntries().filter((e) => !e.use)) expect(examples.join('\n')).toMatch(new RegExp(`${e.name}|Menu`))
  expect(uiCatalog().length).toBeLessThan(7_000)
})

test('the examples and the starting page build, and pass the type check a new repo comes with', async () => {
  expect((await make(everyExample)).ok).toBe(true)
  const dir = tempDir('aina-ui-repo')
  const repo = [
    ...templateFor(['trip'], true),
    { path: 'apps/every/src/main.tsx', content: everyExample },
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
      .filter((l) => l.includes('error TS')),
  ).toHaveLength(2)
  expect(said).toContain('apps/wrong/src/main.tsx')
  expect(said).toMatch(/apps\/wrong\/src\/App\.tsx.*切換用 SegmentedControl/)
}, 30_000)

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
  expect(appPage({ title: '旅行', styles: [], scripts: [], nonce: null, meta: {} })).toContain(
    '<meta property="csp-nonce">',
  )
})
