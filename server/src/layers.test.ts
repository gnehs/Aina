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

type Import = { spec: string; names: string[] }

function importsOf(file: string): Import[] {
  const code = readFileSync(join(src, file), 'utf8')
  const out: Import[] = []
  const re = /^\s*(?:import|export)\s+(?:type\s+)?([\s\S]*?)\s*from\s+['"]([^'"]+)['"]/gm
  for (const m of code.matchAll(re)) {
    const clause = m[1] ?? ''
    const braces = clause.match(/\{([\s\S]*)\}/)
    const names = braces?.[1]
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
    out.push({ spec: m[2] ?? '', names })
  }
  for (const m of code.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm)) out.push({ spec: m[1] ?? '', names: [] })
  for (const m of code.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push({ spec: m[1] ?? '', names: [] })
  return out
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
          if (target === r.from && names.includes(r.name) && !startsWithAny(file, r.allowed) && !isTest(file)) {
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
