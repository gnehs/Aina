/** The child process that builds apps (build.ts). It is the only place esbuild is loaded. */
import { serve } from '../isolate/serve'
import { bundle, startEsbuild } from './bundle'
import { planPackages } from './packages/lockfile'

const jobs = { bundle, plan: planPackages }
export type BuildJobs = typeof jobs

await startEsbuild()
await serve(jobs)
