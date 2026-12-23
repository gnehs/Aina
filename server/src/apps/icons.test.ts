import { afterAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { icons } from '../core/icons'
import { drawingsIn } from '../core/solar-drawings'
import { createIsolates } from '../isolate/pool'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { build } from './build'
import type { BuildJobs } from './build-child'
import { buildLimits } from './limits'
import { createPackageStore } from './packages/store'
import { platformFolders } from './platform'

const root = 'apps/trip'
const packages = createPackageStore({
  dir: tempDir('aina-packages'),
  npm: () => Promise.reject(new Error('nothing here asks npm')),
})('prj')
afterAll(cleanupTempDirs)
const app = (code: string, more: Record<string, string> = {}) => {
  const all = Object.entries({ 'main.tsx': code, ...more })
  const files = all.map(([name, content]) => ({ path: `${root}/src/${name}`, encoding: 'utf8' as const, content }))
  return { root, files }
}
const make = (code: string, more?: Record<string, string>) => build('user:a', app(code, more), null, packages)
const page = (body: string, before = '') => `import { AinaIcon } from '@aina/ui'
import { createRoot } from 'react-dom/client'
${before}
createRoot(document.body).render(${body})`
const script = async (code: string) => {
  const r = await make(code)
  if (!r.ok) throw new Error(JSON.stringify(r.issues))
  return Buffer.from(r.files.find((f) => f.path.endsWith('.js'))?.base64 ?? '', 'base64').toString('utf8')
}

const ui = join(import.meta.dir, '../../../ui')
const drawings = drawingsIn(readFileSync(join(ui, 'src/solar.svg'), 'utf8'))
const drawn = (js: string) =>
  [...drawings].filter(([, d]) => js.includes(JSON.stringify(d).slice(1, -1)) || js.includes(d)).map(([n]) => n)

test('every icon a project can have is there for apps', () => {
  expect([...drawings.keys()].toSorted()).toEqual(icons.map((i) => i.name).toSorted())
})

test('an app has the icons it names, with the credit their license asks for, and no others', async () => {
  const one = await script(page('<AinaIcon name="map-point" />'))
  expect(drawn(one)).toEqual(['map-point'])
  const credit = one.match(/\/\*! Solar Icons .*?\*\//)?.[0] ?? ''
  for (const said of [
    '2.8.0',
    '480 Design',
    'https://solar-icons.dev',
    'CC BY 4.0',
    'creativecommons.org/licenses/by/4.0',
    'Changed:',
  ]) {
    expect(credit).toContain(said)
  }
  const none = await script(page('<b />', "console.log('map-point')"))
  expect(drawn(none)).toEqual([])
  expect(none).not.toContain('Solar Icons')
})

test('a name out of a list or a condition is there too', async () => {
  const js = await script(
    page(
      '<>{kinds.map((k) => <AinaIcon key={k.icon} name={k.icon} />)}</>',
      "const kinds = [{ icon: 'wallet' }, { icon: 'bus' }]",
    ),
  )
  expect(drawn(js).toSorted()).toEqual(['bus', 'wallet'])
})

test('a wrong name is an error where it stands, with the ones like it', async () => {
  const r = await make(page('<AinaIcon\n  onClick={() => 1 > 0}\n  name="map-pointt" />'))
  if (r.ok) throw new Error('built, but should not have')
  expect(r.issues).toHaveLength(1)
  expect(r.issues[0]).toMatchObject({ file: `${root}/src/main.tsx`, line: 6, column: 3 })
  expect(r.issues[0]?.message).toMatch(/^沒有「map-pointt」這個圖示。相近的有：.*map-point(、|$)/)
})

test('a name in a comment, or in a file nobody imports, is no error', async () => {
  const old = `// <AinaIcon name="gone-one" />
/* Before: <AinaIcon name="gone-two" /> */`
  const code = page('<>{/* <AinaIcon name="gone-three" /> */}<AinaIcon name="map-point" /></>', old)
  const unused = 'import { AinaIcon } from \'@aina/ui\'\nexport const Old = () => <AinaIcon name="gone-four" />'
  const r = await make(code, { 'Old.tsx': unused })
  expect(r.ok ? [] : r.issues).toEqual([])
  const used = await make(`import { Old } from './Old'\n${page('<Old />', old)}`, { 'Old.tsx': unused })
  expect(used.ok ? [] : used.issues.map((i) => i.file)).toEqual([`${root}/src/Old.tsx`])
})

/**
 * A build of some two thousand files, which no app asks for: how long it takes says how busy this machine is,
 * and not whether the icons are there. So it has the child of every build, but neither its 20 seconds to
 * build nor the 20 to start.
 */
const patience = 300_000
const unhurried = createIsolates({ startMs: patience })
afterAll(unhurried.stop)
const builder = unhurried.isolate<BuildJobs>({
  entry: join(import.meta.dir, 'build-child.ts'),
  timeoutMs: patience,
  maxMemoryMb: buildLimits.memoryMb,
  folders: platformFolders,
})

test('all of lucide-react can be used, not only a part', async () => {
  const entry = readFileSync(join(ui, 'node_modules/lucide-react/dist/esm/lucide-react.mjs'), 'utf8')
  const names = [...entry.matchAll(/\bas (\w+Icon)\b|default as (\w+)/g)].map((m) => m[1] ?? m[2] ?? '')
  const all = [...new Set(names)].filter((n) => /^[A-Z]/.test(n))
  expect(all.length).toBeGreaterThan(1500)
  const code = `import { ${all.join(', ')} } from 'lucide-react'\nconsole.log([${all.join(', ')}].length)`
  const r = await builder.run('bundle', 'user:a', { ...app(code), packages: null })
  if (!r.ok) throw new Error(`no build: ${r.why}`)
  expect(r.value.ok ? [] : r.value.issues).toEqual([])
}, 330_000)
