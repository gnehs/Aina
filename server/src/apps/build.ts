import { join } from 'node:path'
import type { BuildIssue } from '../core/apps'
import { text } from '../core/text'
import { type FailureReason, isolate } from '../isolate/pool'
import type { BuildJobs } from './build-child'
import type { BundleInput, BundleResult } from './bundle'
import { buildLimits } from './limits'
import type { Plan, PlanResult } from './packages/lockfile'
import type { PackageStore } from './packages/store'
import { platformFolders } from './platform'

const worker = isolate<BuildJobs>({
  entry: join(import.meta.dir, 'build-child.ts'),
  timeoutMs: buildLimits.timeoutMs,
  maxMemoryMb: buildLimits.memoryMb,
  folders: platformFolders,
})

const why: Readonly<Record<FailureReason, () => string>> = {
  timeout: () => text.apps.build.timeout(buildLimits.timeoutMs / 1000),
  crashed: () => text.apps.build.crashed,
  failed: () => text.apps.build.tooComplex,
  busy: () => text.apps.build.busy,
  too_large: () => text.apps.build.tooLarge,
  unconfined: () => text.isolate.off,
}
const about = (message: string, code?: BuildIssue['code']): BuildIssue => ({
  file: null,
  line: null,
  column: null,
  message,
  source: null,
  ...(code && { code }),
})

type Source = Pick<BundleInput, 'root' | 'files' | 'only'>
type Again = {
  /** Nothing is wrong with the source, so the same one is worth another try. */
  readonly again?: true
}
const stopped = (r: { readonly why: FailureReason }) => ({
  ok: false as const,
  issues: [about(why[r.why]())],
  ...((r.why === 'busy' || r.why === 'unconfined') && { again: true as const }),
})

/** The npm packages an app uses, by the repo's lockfile. Whatever the lockfile says, only its child pays. */
export async function planOf(owner: string, source: Source): Promise<PlanResult & Again> {
  const files = source.files.filter((f) => f.encoding === 'utf8')
  const r = await worker.run('plan', owner, { root: source.root, files })
  return r.ok ? r.value : stopped(r)
}

/**
 * An app's source as static files, or why it could not be built. Whatever the source does, only its child
 * pays. `plan` is null for a repo without a lockfile, which needs no packages from npm.
 */
export async function build(
  owner: string,
  source: Source,
  plan: Plan | null,
  store: PackageStore,
): Promise<BundleResult & Again> {
  const once = async (): Promise<BundleResult & Again> => {
    const got = plan && (await store.get(plan.packages))
    if (got && !got.ok) {
      const issues = [about(got.why, got.offline ? 'offline' : undefined)]
      return { ok: false, issues, ...(got.again && { again: true }) }
    }
    const tarballs = got?.tarballs ?? {}
    const packages = plan && { plan, tarballs }
    // Its child is handed these files and no other: not the folder they are in, which every project shares.
    const r = await worker.run('bundle', owner, { ...source, packages }, { read: Object.values(tarballs) })
    if (!r.ok) return stopped(r)
    const { value } = r
    if (!value.ok) return { ...value, ...(value.damaged && { again: true }) }
    const program = value.server ? Buffer.byteLength(value.server.source) : 0
    const bytes = value.files.reduce((sum, f) => sum + (f.base64.length * 3) / 4, program)
    const tooLarge = { ok: false as const, issues: [about(text.apps.build.tooLarge)], own: value.own }
    return bytes > buildLimits.outputBytes ? tooLarge : value
  }
  const result = await once()
  const bad = result.ok ? undefined : plan?.packages.find((p) => p.id === result.damaged)
  if (!bad) return result
  // A file that went bad on the disk is thrown away and asked for once more.
  store.drop(bad)
  return once()
}
