import { join } from 'node:path'
import type { BuildIssue } from '../core/apps'
import { text } from '../core/text'
import { type FailureReason, isolate } from '../isolate/pool'
import type { BuildJobs } from './build-child'
import type { BundleInput, BundleResult } from './bundle'
import { buildLimits } from './limits'
import { platformFolders } from './platform'

const worker = isolate<BuildJobs>({
  entry: join(import.meta.dir, 'build-child.ts'),
  timeoutMs: buildLimits.timeoutMs,
  maxMemoryMb: buildLimits.memoryMb,
  folders: platformFolders,
})

const why: Record<FailureReason, string> = {
  timeout: text.apps.build.timeout(buildLimits.timeoutMs / 1000),
  crashed: text.apps.build.crashed,
  failed: text.apps.build.tooComplex,
  busy: text.apps.build.busy,
  too_large: text.apps.build.tooLarge,
  unconfined: text.isolate.off,
}
const about = (message: string): BuildIssue => ({ file: null, line: null, column: null, message, source: null })

/**
 * An app's source as static files, or why it could not be built. Whatever the source does, only its child
 * pays. `again`: nothing is wrong with the source, so the same one is worth another try.
 */
export async function build(owner: string, input: BundleInput): Promise<BundleResult & { readonly again?: true }> {
  const r = await worker.run('bundle', owner, input)
  if (!r.ok)
    return {
      ok: false,
      issues: [about(why[r.why])],
      ...((r.why === 'busy' || r.why === 'unconfined') && { again: true }),
    }
  if (!r.value.ok) return r.value
  const bytes = r.value.files.reduce((sum, f) => sum + (f.base64.length * 3) / 4, 0)
  return bytes > buildLimits.outputBytes ? { ok: false, issues: [about(text.apps.build.tooLarge)] } : r.value
}
