import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { type Layer, layers, packageHomes, restrictedSymbols } from './layers'

const src = import.meta.dir
const isTest = (file: string) => file.endsWith('.test.ts')

function sourceFiles(): string[] {
  return [...new Bun.Glob('**/*.ts').scanSync({ cwd: src })].sort()
}

function layerOf(file: string): Layer | null {
  if (isTest(file)) return layers.find((l) => l.name === 'testing') ?? null
  return layers.find((l) => l.paths.some((p) => file === p || file.startsWith(p))) ?? null
}

/** names is what the import can reach: the braced names, or ['*'] for namespace, default, require and import(). */
type Import = { spec: string; names: string[] }

const everything = ['*']

/** Every way a module can be loaded: static import/export, side-effect import, require(), import(). */
export function importsIn(code: string): Import[] {
  const out: Import[] = []
  const re = /^\s*(?:import|export)\s+(?:type\s+)?([\w$\s{},*]*?)\s*from\s+['"]([^'"]+)['"]/gm
  for (const m of code.matchAll(re)) {
    const clause = m[1] ?? ''
    const braces = clause.match(/\{([\s\S]*)\}/)
    const named = braces?.[1]
      ? braces[1]
          .split(',')
          .map(
            (s) =>
              s
                .replace(/^\s*type\s+/, '')
                .split(/\s+as\s+/)[0]
                ?.trim() ?? '',
          )
          .filter(Boolean)
      : []
    const rest = braces ? clause.replace(braces[0], '') : clause
    out.push({ spec: m[2] ?? '', names: /[*\w$]/.test(rest.replace(/^\s*type\b/, '')) ? [...named, '*'] : named })
  }
  for (const m of code.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm)) out.push({ spec: m[1] ?? '', names: [] })
  const loaders = /\b(?:import|require)\s*\(\s*(?:'([^']*)'|"([^"]*)"|`([^`]*)`|([^)'"`\s][^)]*))\s*\)/g
  for (const m of code.matchAll(loaders)) {
    const literal = m[1] ?? m[2] ?? m[3]
    if (literal !== undefined && !literal.includes('${')) out.push({ spec: literal, names: everything })
    else out.push({ spec: computedSpec, names: everything })
  }
  return out
}

/** A load whose path is computed at run time; the layer table cannot check it, so it is a violation. */
const computedSpec = '<computed>'

function importsOf(file: string): Import[] {
  return importsIn(readFileSync(join(src, file), 'utf8'))
}

function resolveLocal(file: string, spec: string): string {
  const path = normalize(join(dirname(file), spec))
  return path.endsWith('.ts') ? path : `${path}.ts`
}

const startsWithAny = (file: string, homes: readonly string[]) => homes.some((h) => file === h || file.startsWith(h))

test('every source file belongs to a layer', () => {
  const orphans = sourceFiles().filter((f) => layerOf(f) === null)
  expect(orphans).toEqual([])
})

test('imports follow the layer table', () => {
  const violations: string[] = []
  for (const file of sourceFiles()) {
    const layer = layerOf(file)
    if (!layer) continue
    for (const { spec, names } of importsOf(file)) {
      if (spec === computedSpec) {
        if (!isTest(file)) violations.push(`${file}: loads a module from a computed path`)
        continue
      }
      if (spec.startsWith('.')) {
        const target = resolveLocal(file, spec)
        if (target.startsWith('..')) {
          violations.push(`${file}: imports outside server/src (${spec})`)
          continue
        }
        const targetLayer = layerOf(target)
        if (!targetLayer) continue
        if (layer.mayImport !== 'all' && targetLayer !== layer && !layer.mayImport.includes(targetLayer.name)) {
          violations.push(`${file} (${layer.name}) → ${target} (${targetLayer.name})`)
        }
        if (layer.name === 'features' && file.startsWith('kinds/') && target.startsWith('kinds/')) {
          const own = file.split('/')[1]
          const other = target.split('/')[1]
          if (other !== own && !target.startsWith('kinds/registry') && !target.startsWith('kinds/kind')) {
            violations.push(`${file} → ${target}: a kind must not import another kind`)
          }
        }
        for (const r of restrictedSymbols) {
          const reaches = names.includes(r.name) || names.includes('*')
          if (target === r.from && reaches && !startsWithAny(file, r.allowed) && !isTest(file)) {
            violations.push(`${file}: ${r.name} from ${r.from} is reserved for ${r.allowed.join(', ')}`)
          }
        }
      } else {
        for (const [pkg, homes] of Object.entries(packageHomes)) {
          if ((spec === pkg || spec.startsWith(`${pkg}/`)) && !startsWithAny(file, homes) && !isTest(file)) {
            violations.push(`${file}: ${pkg} may only be imported from ${homes.join(', ')}`)
          }
        }
      }
    }
  }
  expect(violations).toEqual([])
})

test('bun:sqlite appears in exactly one file, tests included', () => {
  const users = sourceFiles().filter((f) => importsOf(f).some((i) => i.spec === 'bun:sqlite'))
  expect(users).toEqual(['store/sqlite.ts'])
})

test('the layer check catches a violation it is meant to catch', () => {
  const file = 'core/example.ts'
  const layer = layerOf(file)
  const target = layerOf(resolveLocal(file, '../store/sqlite'))
  expect(layer?.name).toBe('core')
  expect(target?.name).toBe('store')
  expect(layer?.mayImport).not.toContain('store')
})

test('the import scan sees namespace imports, require and dynamic imports, including backticks', () => {
  // Spelled IMPORT and REQUIRE here so the scan of this very file does not count the probes.
  const seen = (probe: string) =>
    importsIn(probe.replaceAll('IMPORT', 'import').replaceAll('REQUIRE', 'require')).map((i) => [
      i.spec,
      i.names.includes('*'),
    ])
  expect(seen("IMPORT * as session from '../auth/session'")).toEqual([['../auth/session', true]])
  expect(seen("export * from '../gate/gate'")).toEqual([['../gate/gate', true]])
  expect(seen("IMPORT gate from '../gate/gate'")).toEqual([['../gate/gate', true]])
  expect(seen("IMPORT { type Handle } from '../gate/gate'")).toEqual([['../gate/gate', false]])
  expect(seen("const { Database } = REQUIRE('bun:sqlite')")).toEqual([['bun:sqlite', true]])
  expect(seen('const m = await IMPORT(`../store/sqlite`)')).toEqual([['../store/sqlite', true]])
  expect(seen("const { storeOf } = await IMPORT('../gate/gate')")).toEqual([['../gate/gate', true]])
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the probe is source text with a computed path
  expect(seen('const m = await IMPORT(`../store/${name}`)')).toEqual([['<computed>', true]])
  expect(seen('const m = await IMPORT(path)')).toEqual([['<computed>', true]])
})
