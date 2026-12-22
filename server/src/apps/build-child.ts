/** The child process that builds apps (build.ts). It is the only place esbuild is loaded. */
import { serve } from '../isolate/serve'
import { bundle } from './bundle'

const jobs = { bundle }
export type BuildJobs = typeof jobs

serve(jobs)
