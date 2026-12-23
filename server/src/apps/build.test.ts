import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as esbuild from 'esbuild-wasm/esm/browser'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { build } from './build'
import { type BundleResult, isTextSource, type SourceFile } from './bundle'
import { createPackageStore } from './packages/store'

const file = (path: string, content: string): SourceFile => ({ path, encoding: 'utf8', content })
const root = 'apps/trip'
const packages = createPackageStore({
  dir: tempDir('aina-packages'),
  npm: () => Promise.reject(new Error('nothing here asks npm')),
})('prj')
const make = (files: Record<string, string>) => {
  const source = { root, files: Object.entries(files).map(([path, content]) => file(path, content)) }
  return build('user:a', source, null, packages)
}
const main = (code: string) => ({ [`${root}/src/main.tsx`]: code })

const textOf = (r: BundleResult) => {
  if (!r.ok) throw new Error(JSON.stringify(r.issues))
  return r.files.map((f) => Buffer.from(f.base64, 'base64').toString('utf8')).join('\n')
}
const issuesOf = (r: BundleResult) => {
  if (r.ok) throw new Error('built, but should not have')
  return r.issues
}

/** A real file outside every repo, and a mark that anything run at build time would leave. */
const outside = tempDir('aina-outside')
const secret = join(outside, 'secret.ts')
const ran = join(outside, 'ran')
writeFileSync(secret, "export const s = 'OUTSIDE_SECRET'\nexport default s\n")
writeFileSync(join(outside, 'secret.css'), '.x{content:"OUTSIDE_SECRET"}')
afterAll(cleanupTempDirs)

const leave = `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(ran)}, '1')`

test('an app becomes one script and one stylesheet, with what it shows bundled in', async () => {
  const r = await make({
    ...main(`import './look.css'
      import { createRoot } from 'react-dom/client'
      import { useRows } from '@aina/sdk'
      import '@aina/sdk/style.css'
      import { price } from '@home/money'
      const App = () => <b>{price(useRows('nd_x').data?.total ?? 0)}</b>
      createRoot(document.getElementById('root')!).render(<App />)`),
    [`${root}/src/look.css`]: 'b { color: rebeccapurple }',
    'packages/money/package.json': '{ "name": "@home/money" }',
    'packages/money/src/index.ts': "export const price = (n: number) => 'NT$' + n",
  })
  const all = textOf(r)
  expect(r.ok && r.files.map((f) => f.path.replace(/-[A-Z0-9]{8}/, ''))).toEqual(['app.js', 'app.css'])
  expect(all).toContain('NT$')
  expect(all).toMatch(/color:(#639|rebeccapurple)/)
  // Error reports work even for an app that never imports the SDK.
  expect(textOf(await make(main('document.title = "x"')))).toMatch(/_aina\/.*unhandledrejection/s)
})

test('images become files next to the script', async () => {
  const files: SourceFile[] = [
    file(`${root}/src/main.tsx`, "import cat from './cat.png'\ndocument.body.append(cat)"),
    { path: `${root}/src/cat.png`, encoding: 'base64', content: Buffer.from([1, 2, 3]).toString('base64') },
  ]
  const r = await build('user:a', { root, files }, null, packages)
  expect(isTextSource('a.png')).toBe(false)
  const image = r.ok && r.files.find((f) => f.path.startsWith('assets/cat-'))
  expect(image && [...Buffer.from(image.base64, 'base64')]).toEqual([1, 2, 3])
  expect(textOf(r)).toContain('/assets/cat-')
})

describe('nothing in a repo runs or reaches past it', () => {
  const up = '../'.repeat(20)
  const cases: Record<string, Record<string, string>> = {
    'a relative path out of the repo': main(`import s from '${up}${secret.slice(1)}'; console.log(s)`),
    'an absolute path': main(`import s from '${secret}'; console.log(s)`),
    'a file: address': main(`import s from 'file://${secret}'; console.log(s)`),
    'a dynamic import': main(`import('${secret}').then(console.log)`),
    require: main(`console.log(require('${secret}'))`),
    'a macro': main(`import { s } from '${secret}' with { type: 'macro' }; console.log(s())`),
    'a macro: address': main(`import { s } from 'macro:${secret}'; console.log(s())`),
    'the text of a file': main(`import s from '${secret}' with { type: 'text' }; console.log(s)`),
    '?raw': main(`import s from '${secret}?raw'; console.log(s)`),
    'node:fs': main(leave),
    'a CSS import': { ...main("import './a.css'"), [`${root}/src/a.css`]: `@import '${outside}/secret.css';` },
    'a CSS url': { ...main("import './a.css'"), [`${root}/src/a.css`]: `b{background:url(${up}etc/hosts)}` },
    'a remote CSS import': {
      ...main("import './a.css'"),
      [`${root}/src/a.css`]: '@import "https://evil.example/a.css";',
    },
    'a remote script': main("import 'https://evil.example/a.js'"),
    'tsconfig paths': {
      ...main("import s from '@s'; console.log(s)"),
      [`${root}/tsconfig.json`]: JSON.stringify({ compilerOptions: { baseUrl: '/', paths: { '@s': [secret] } } }),
    },
    'package.json imports': {
      ...main("import s from '#s'; console.log(s)"),
      [`${root}/package.json`]: JSON.stringify({ imports: { '#s': secret } }),
    },
    'a package whose main points out': {
      ...main("import s from 'evil'; console.log(s)"),
      'packages/evil/package.json': JSON.stringify({ name: 'evil', main: `${up}${secret.slice(1)}` }),
    },
    'another app': {
      ...main("import '../../other/src/a'"),
      'apps/other/src/a.ts': 'export const s = "OUTSIDE_SECRET"',
    },
    'a package nobody added': main("import 'lodash'"),
  }
  for (const [name, files] of Object.entries(cases)) {
    test(name, async () => {
      const issues = issuesOf(await make(files))
      expect(issues[0]?.file).toStartWith(root)
      expect(issues[0]?.line).toBeGreaterThan(0)
      expect(JSON.stringify(issues)).not.toContain('OUTSIDE_SECRET')
      expect(existsSync(ran)).toBe(false)
    })
  }

  test('config files and scripts are only files', async () => {
    const configs = ['vite.config.ts', 'postcss.config.js', 'tailwind.config.js', 'bunfig.toml', '.env', 'bun.lock']
    const r = await make({
      ...main('console.log("ok")'),
      ...Object.fromEntries(configs.flatMap((f) => [f, `${root}/${f}`].map((p) => [p, leave]))),
      'package.json': JSON.stringify({ scripts: { preinstall: `touch ${ran}`, postinstall: `touch ${ran}` } }),
      [`${root}/tsconfig.json`]: JSON.stringify({ extends: secret, compilerOptions: { jsxImportSource: outside } }),
      [`${root}/package.json`]: JSON.stringify({ scripts: { build: `touch ${ran}` } }),
    })
    expect(textOf(r)).toContain('"ok"')
    expect(textOf(r)).not.toContain('OUTSIDE_SECRET')
    expect(existsSync(ran)).toBe(false)
  })

  test('the tool itself cannot read the disk', async () => {
    const wasm = Bun.resolveSync('esbuild-wasm/esbuild.wasm', import.meta.dir)
    await esbuild.initialize({ wasmModule: await WebAssembly.compile(readFileSync(wasm)), worker: false })
    const direct = esbuild.build({ entryPoints: [secret], bundle: true, write: false, logLevel: 'silent' })
    const outcome = await direct.then(
      () => 'read it',
      (e: Error) => e.message,
    )
    expect(outcome).toContain('Could not resolve')
  })
})

describe('what is wrong is said where it is', () => {
  test('a syntax error', async () => {
    const [issue] = issuesOf(await make(main('const a = 1\nconst b = <p>\n')))
    expect(issue).toMatchObject({ file: `${root}/src/main.tsx` })
    expect(issue?.line).toBeGreaterThan(1)
  })
  test('a missing file, a package nobody added and a Git LFS pointer, all at once', async () => {
    const issues = issuesOf(
      await make({
        ...main("import './nope'\nimport 'lodash'\nimport d from './d.txt'\nconsole.log(d)"),
        [`${root}/src/d.txt`]: 'version https://git-lfs.github.com/spec/v1\noid sha256:0\nsize 1\n',
      }),
    )
    expect(issues.map((i) => i.line)).toEqual(expect.arrayContaining([1, 2]))
    const messages = issues.map((i) => i.message).join('\n')
    expect(messages).toContain('找不到「./nope」')
    expect(messages).toContain('pnpm add lodash')
    expect(messages).toContain('Git LFS')
    expect(JSON.stringify(issues)).not.toContain(import.meta.dir)
  })
  test('no entry', async () => {
    expect(issuesOf(await make({ [`${root}/index.tsx`]: '' }))[0]?.message).toContain('src/main.tsx')
  })
})

test('a server side may import what Node brings, and a page may not', async () => {
  const uses = "import { tmpdir } from 'node:os'\nimport 'fs'\n"
  const r = await make({
    ...main('document.title = "x"'),
    [`${root}/server/index.ts`]: `${uses}export default { fetch: () => new Response(tmpdir()) }`,
  })
  if (!r.ok) throw new Error(JSON.stringify(r.issues))
  expect(r.server?.source).toMatch(/from ?"node:os"/)
  expect(issuesOf(await make(main(`${uses}document.title = tmpdir()`)))).toHaveLength(2)
})

describe('source made to be expensive costs only its own build', () => {
  const deep = 1_000_000
  test('nesting too deep for a parser is refused, and the next build works', async () => {
    expect(issuesOf(await make(main(`x = ${'('.repeat(deep)}`))).length).toBeGreaterThan(0)
    const json = await make({ ...main("import './a.json'"), [`${root}/src/a.json`]: '['.repeat(deep) })
    expect(issuesOf(json).length).toBeGreaterThan(0)
    expect(textOf(await make(main('console.log("still here")')))).toContain('still here')
  })
})
