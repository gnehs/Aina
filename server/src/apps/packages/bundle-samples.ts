/**
 * Puts the npm packages the sample APPs are built with (server/samples) in server/sample-packages, so that
 * they build on an Aina without a network. `bun server/src/apps/packages/bundle-samples.ts`, when an image
 * is built (Dockerfile). The list is the samples' lockfiles, and each file is checked against the SHA-512
 * there, the way the store checks what npm sends.
 */
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { z } from '../../core/schema'
import { bundledFolder } from './bundled'
import type { Locked } from './names'
import { askingFor, npmAt } from './npm'
import { createPackageStore } from './store'

const samples = join(import.meta.dir, '..', '..', '..', 'samples')
const Lockfile = z.object({
  packages: z.record(z.string(), z.object({ resolution: z.object({ integrity: z.string() }) })),
})

/** Every package the samples' lockfiles name, once. */
export function samplePackages(): Locked[] {
  const all = new Map<string, Locked>()
  for (const sample of readdirSync(samples, { withFileTypes: true }).filter((e) => e.isDirectory())) {
    const source = readFileSync(join(samples, sample.name, 'repo', 'pnpm-lock.yaml'), 'utf8')
    for (const [id, { resolution }] of Object.entries(Lockfile.parse(Bun.YAML.parse(source)).packages)) {
      const at = id.indexOf('@', 1)
      all.set(id, { id, name: id.slice(0, at), version: id.slice(at + 1), integrity: resolution.integrity })
    }
  }
  return [...all.values()]
}

if (import.meta.main) {
  const npm = askingFor({ ask: npmAt(), now: Date.now })
  const got = await createPackageStore({ dir: bundledFolder, npm })('samples').get(samplePackages())
  if (!got.ok) throw new Error(got.why)
  rmSync(join(bundledFolder, 'incoming'), { recursive: true, force: true })
  console.log(`${Object.keys(got.tarballs).length} packages in ${bundledFolder}`)
}
