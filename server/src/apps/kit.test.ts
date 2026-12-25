/** What APPs are written with in the terminal is what the platform builds them with. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sdkDeclaration, templateFor } from './template'

const root = join(import.meta.dir, '..', '..', '..')
type Package = { dependencies: Record<string, string>; devDependencies: Record<string, string> }
const packageOf = (name: string): Package => JSON.parse(readFileSync(join(root, name, 'package.json'), 'utf8'))
const [kit, sdk, ui] = [packageOf('app-kit'), packageOf('sdk'), packageOf('ui')]

test('the same React and icons, and every version is fixed', () => {
  expect(kit.dependencies).toMatchObject(sdk.dependencies)
  expect(kit.dependencies['lucide-react']).toBe(ui.dependencies['lucide-react'] ?? 'none')
  expect(kit.dependencies['@types/react']).toBe(sdk.devDependencies['@types/react'])
  for (const [name, version] of Object.entries(kit.dependencies)) {
    if (!name.startsWith('@aina/')) expect([name, version]).toEqual([name, expect.stringMatching(/^\d+\.\d+\.\d+$/)])
  }
})

test('a new repo asks for none of it, or each project would have it once more', () => {
  for (const { path, content } of templateFor(['trip'], true).filter((f) => f.path.endsWith('package.json'))) {
    const { dependencies, devDependencies }: Partial<Package> = JSON.parse(content)
    const again = Object.keys({ ...dependencies, ...devDependencies }).filter((name) => name in kit.dependencies)
    expect([path, again]).toEqual([path, []])
  }
})

test('the SDK as a package declares what a repo’s own declarations do', () => {
  const declared = readFileSync(join(root, 'sdk/src/package.d.ts'), 'utf8')
  const names = (from: string) => [...from.matchAll(/export (?:declare )?const (\w+): Sdk/g)].map((m) => m[1])
  expect(names(declared)).toEqual(names(sdkDeclaration()))
})
