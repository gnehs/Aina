import { afterAll, beforeAll, expect, test } from 'bun:test'
import { buildApp, type Files, madeOf, run } from '../../testing/built-app'
import { type FakeNpm, fakeNpm } from '../../testing/npm'
import { cleanupTempDirs, tempDir } from '../../testing/tmp'
import { askingFor, npmAt } from './npm'
import { createPackageStore, type PackageStore } from './store'

/**
 * Packages people really use, which this repo has installed for itself. An image of Aina has not, so these
 * are not among the tests that run in one (testing/confined-docker.ts).
 */
const root = 'apps/trip'
let npm: FakeNpm
let store: PackageStore
beforeAll(() => {
  npm = fakeNpm()
  const asking = askingFor({ ask: npmAt(npm.url), now: Date.now })
  store = createPackageStore({ dir: tempDir('aina-packages-real'), npm: asking })('prj')
})
afterAll(async () => {
  await npm.stop()
  cleanupTempDirs()
})
const main = (code: string): Files => ({ [`${root}/src/main.tsx`]: code })
const built = async (files: Files) => madeOf(await buildApp(root, files, store))

test('CommonJS, its plugins, and a stylesheet with what it points at', async () => {
  npm.addInstalled('dayjs', '1.11.23')
  npm.addInstalled('@xterm/xterm', '6.0.0')
  npm.add(
    { name: 'fonts', version: '1.0.0' },
    {
      'fonts.css':
        '@font-face{font-family:F;src:url(./f/a.eot?#iefix),url("./f/a.ttf#x")}@import "./more.css";.f{color:red}',
      'more.css': '.more{background:url(dot.png)}',
      'dot.png': new Uint8Array(30_000).fill(7),
      'f/a.eot': 'EOT',
      'f/a.ttf': 'TTF',
    },
  )
  const r = await built({
    ...npm.repo({ dayjs: '1.11.23', '@xterm/xterm': '6.0.0', fonts: '1.0.0' }),
    ...main(`import dayjs from 'dayjs'
        import utc from 'dayjs/plugin/utc'
        import '@xterm/xterm/css/xterm.css'
        import './look.css'
        dayjs.extend(utc)
        globalThis.out = dayjs.utc('2026-02-01').format('YYYY/MM/DD')`),
    [`${root}/src/look.css`]: '@import "fonts/fonts.css"; b{color:blue}',
  })
  expect(run(r.js)).toBe('2026/02/01')
  expect(r.css).toContain('.xterm')
  expect(r.css).toMatch(/\/assets\/a-\w+\.eot\?#iefix/)
  expect(r.files.map((f) => f.path.replace(/-\w+\./, '.')).toSorted()).toContain('assets/a.ttf')
  expect(r.packages.map((p) => p.name)).toEqual(expect.arrayContaining(['dayjs', '@xterm/xterm', 'fonts']))
  for (const p of r.packages) expect(p.bytes).toBeGreaterThan(0)
})

test('packages for React get the one React of the platform, whatever version the lockfile has', async () => {
  npm.addInstalled('react-remove-scroll', '2.7.2')
  npm.addInstalled('use-sync-external-store', '1.6.0')
  npm.add({ name: 'react', version: '17.0.0' }, { 'index.js': 'module.exports = "OLD_REACT"' })
  const alone = await built(
    main(`import { createRoot } from 'react-dom/client'
      createRoot(document.body).render(<b />)`),
  )
  const r = await built({
    ...npm.repo({ 'react-remove-scroll': '2.7.2', 'use-sync-external-store': '1.6.0', react: '17.0.0' }),
    ...main(`import { createRoot } from 'react-dom/client'
        import { RemoveScroll } from 'react-remove-scroll'
        import { useSyncExternalStoreWithSelector } from 'use-sync-external-store/with-selector'
        console.log(useSyncExternalStoreWithSelector)
        createRoot(document.body).render(<RemoveScroll><b /></RemoveScroll>)`),
  })
  const reacts = (js: string) => js.match(/react\.transitional\.element/g)?.length
  expect(reacts(r.js)).toBe(reacts(alone.js))
  expect(r.js).not.toContain('OLD_REACT')
  expect(npm.asked.map((a) => a.path).join()).not.toMatch(/(^|,)react\//)
  expect(r.packages.map((p) => p.name)).toContain('react-remove-scroll-bar')
  expect(r.packages.map((p) => p.name)).not.toContain('react')
})
