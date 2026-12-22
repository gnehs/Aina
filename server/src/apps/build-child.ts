/** The child process that builds apps (build.ts). It is the only place esbuild is loaded. */
import { serve } from '../isolate/serve'
import { bundle, startEsbuild } from './bundle'

const jobs = { bundle }
export type BuildJobs = typeof jobs

await startEsbuild()
await serve(jobs)
