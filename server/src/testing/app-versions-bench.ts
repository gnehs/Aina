/**
 * How much of the disk the versions of an app take (docs/decisions/73). An app with React and two packages from npm
 * is pushed and put live again and again, with one line changed each time, to another length: what comes after it
 * moves, as with most changes, so no two maps are the same. The packages are the ones installed
 * here, so nothing is downloaded. Run:
 *   bun src/testing/app-versions-bench.ts push <new data folder> [pushes]
 *   bun src/testing/app-versions-bench.ts tidy <data folder> [days]
 * `tidy` is what the hourly round does, also to versions from before an upgrade. With days, so much later: the
 * restore points that keep old versions are thinned out as they are then.
 */
import { existsSync, lstatSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { ProjectId } from '../core/ids'
import { dataPaths } from '../store/paths'
import { checkout, createNode, overview, publish, serveWorld } from './apps'
import { fakeNpm } from './npm'
import { cleanupTempDirs } from './tmp'
import { createWorld } from './world'

const [mode, dir = '', given] = process.argv.slice(2)
const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1).padStart(7)

/** What is on the disk, with a file that has several names counted once. */
function taken(projectId: ProjectId) {
  const root = dataPaths(dir).project(projectId).appBuilds
  const kinds: Record<string, number> = { scripts: 0, maps: 0, other: 0 }
  const seen = new Set<number>()
  for (const f of existsSync(root) ? readdirSync(root, { recursive: true, withFileTypes: true }) : []) {
    const at = lstatSync(join(f.parentPath, f.name))
    if (!f.isFile() || seen.has(at.ino)) continue
    seen.add(at.ino)
    const kind = /\.map(\.gz)?$|^map\.json/.test(f.name) ? 'maps' : f.name.endsWith('.js') ? 'scripts' : 'other'
    kinds[kind] = (kinds[kind] ?? 0) + at.blocks * 512
  }
  const versions = existsSync(root) ? readdirSync(root).length : 0
  const all = Object.values(kinds).reduce((a, b) => a + b, 0)
  const parts = Object.entries(kinds).map(([kind, bytes]) => `${kind} ${mb(bytes)}`)
  return `${String(versions).padStart(3)} versions  ${mb(all)} MB  (${parts.join('  ')})`
}

if (mode === 'push') {
  const npm = fakeNpm()
  const packages = { zod: '4.6.7', dayjs: '1.11.23' }
  for (const [name, version] of Object.entries(packages)) npm.addInstalled(name, version)
  const s = serveWorld({ npm: npm.url }, dir)
  const ann = s.world.user('小安')
  const project = await s.world.createProject(ann)
  const agent = s.world.agent(ann, '夥伴甲')
  const page = await createNode(s.world, ann.session, project, 'app', '行程')
  const repo = await checkout(s, project, s.world.agentToken(agent))
  const { folder } = await overview(s.world, s.world.agentSession(agent), project, page)
  const picture = crypto.getRandomValues(new Uint8Array(60_000))
  for (let n = 1; n <= Number(given ?? 30); n++) {
    repo.write({
      ...npm.repo(packages),
      [`${folder}/src/look.css`]: 'main { display: grid; gap: 1rem }\n',
      [`${folder}/src/cover.png`]: picture,
      [`${folder}/src/main.tsx`]: `import dayjs from 'dayjs'
import { createRoot } from 'react-dom/client'
import { z } from 'zod'
import cover from './cover.png'
import './look.css'

const Trip = z.object({ name: z.string(), from: z.string() })
const trip = Trip.parse({ name: '第 ${n} 次改${'，又改'.repeat(n)}', from: '2026-12-26' })
const App = () => (
  <main>
    <img src={cover} alt="" />
    <h1>{trip.name}</h1>
    <time>{dayjs(trip.from).format('M/D')}</time>
  </main>
)
createRoot(document.getElementById('root')!).render(<App />)
`,
    })
    const pushed = await repo.push(`第 ${n} 次改`)
    if (pushed.code !== 0) throw new Error(pushed.out)
    const { latest, live } = await overview(s.world, s.world.agentSession(agent), project, page)
    if (!latest?.ok) throw new Error(JSON.stringify(latest))
    // The first is its owner's to put live. After that the agent's own go live by themselves.
    const done = latest.buildId === live?.buildId ? null : await publish(s.world, ann, project, page, latest.buildId)
    if (done && !done.ok) throw new Error(JSON.stringify(done.error))
    if (n === 1 || n % 10 === 0) console.log(`after push ${String(n).padStart(3)}: ${taken(project)}`)
  }
  await s.close()
  await npm.stop()
} else if (mode === 'tidy') {
  const later = Number(given ?? 0) * 24 * 60 * 60_000
  const w = createWorld(dir, { now: () => new Date(Date.now() + later) })
  const projects = w.aina.aina.projectSummaries()
  for (const p of projects) console.log(`before: ${taken(p.id)}`)
  // As at the start. It opens every project, which is no part of what is measured.
  w.aina.pointSchedule.tick()
  let [last, longest] = [performance.now(), 0]
  const tick = () => {
    const now = performance.now()
    longest = Math.max(longest, now - last)
    last = now
    ticking = setImmediate(tick)
  }
  let ticking = setImmediate(tick)
  const start = performance.now()
  const failed = await w.aina.tidyApps()
  clearImmediate(ticking)
  longest = Math.max(longest, performance.now() - last)
  for (const p of projects) console.log(`after:  ${taken(p.id)}`)
  console.log(`took ${Math.round(performance.now() - start)} ms, others waited at most ${Math.round(longest)} ms`)
  if (failed.length > 0) console.error(failed)
  w.close()
}
cleanupTempDirs()
