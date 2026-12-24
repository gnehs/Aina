/** A project whose app has a server side that schedules and webhooks run, in this process (backend-runner.ts). */
import type { AppConnections, ConnectCaller } from '../actions/app-connections'
import type { AppOverview } from '../apps/service'
import type { EnvCall } from '../backend/contract'
import type { ProjectId } from '../core/ids'
import { checkout, createNode, overview, publish, serveWorld } from './apps'
import { createInProcessRunner } from './backend-runner'
import type { WorldOptions } from './world'

/**
 * `scheduled` does what its cron says, for want of anything else a test could tell it: it writes, asks a service
 * and writes again. `/api/hooks/…` does what the body says.
 */
const program = (trips: string) => `
const trips = '${trips}'
const code = (work) => work.then(() => 'done', (e) => e.code)
const work = async (env, name) => {
  const me = await env.me()
  await code(env.database(trips).insert({ 名稱: name + '：' + me.name + (me.canWrite ? '可寫' : '只讀') }))
  const out = await code(env.weather.fetch('/now', { method: 'POST', body: name }))
  await code(env.database(trips).insert({ 名稱: name + '之後：' + out }))
}
export default {
  async scheduled(controller, env, ctx) {
    if (controller.cron === '13 13 13 * *') throw new Error('排程壞了')
    await work(env, controller.cron + ' ' + controller.scheduledTime)
  },
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url)
    if (!pathname.startsWith('/api/hooks/')) return new Response('一般的請求')
    const body = await request.text()
    if (body === '壞掉') throw new Error('收信壞了')
    if (body === '退回') return new Response('不要這個', { status: 422 })
    if (body === '不回應') return new Promise(() => {})
    const headers = Object.fromEntries(request.headers)
    await code(env.database(trips).insert({ 名稱: body }))
    return Response.json({ method: request.method, pathname, headers, bytes: body.length })
  },
}
`

export async function setupAppRuns(site: WorldOptions = {}) {
  const backend = createInProcessRunner()
  const outside: { caller: ConnectCaller; call: Extract<EnvCall, { kind: 'connect' }> }[] = []
  /** What a test does while the program waits for a service. */
  const during = { ask: null as (() => Promise<unknown>) | null }
  const connections: AppConnections = {
    async send(caller, call) {
      outside.push({ caller, call })
      await during.ask?.()
      return { kind: 'response', status: 200, headers: [], body: new Blob(['好']).stream() }
    },
  }
  const s = serveWorld({ backendRunner: backend.runner, appConnections: connections, sweepMs: 50, ...site })
  const w = s.world
  const ann = w.user('小安', { admin: true })
  const projectId = await w.createProject(ann)
  const agent = w.agent(ann, '小幫手')
  const bot = w.agentSession(agent)
  const trips = await createNode(w, ann.session, projectId, 'database', '行程')
  const nodeId = await createNode(w, ann.session, projectId, 'app', '行程整理')
  const repo = await checkout(s, projectId, w.agentToken(agent))
  const { folder } = await overview(w, ann.session, projectId, nodeId)

  /** Pushes these files and answers what stands there then. */
  async function push(files: Record<string, string>): Promise<AppOverview> {
    repo.write(files)
    const r = await repo.push('改')
    if (r.code !== 0) throw new Error(r.out)
    const now = await overview(w, ann.session, projectId, nodeId)
    if (now.latest?.issues.length) throw new Error(JSON.stringify(now.latest.issues))
    return now
  }
  const weather = { url: 'https://weather.example', write: true }
  const manifest = (more: object = {}) => ({
    [`${folder}/aina.json`]: JSON.stringify({ write: [trips], connect: { weather }, ...more }),
  })
  const first = await push({ ...manifest(), [`${folder}/server/index.ts`]: program(trips) })
  const newest = first.versions[0]
  if (!newest) throw new Error('nothing was built')

  const x = {
    ...{ s, w, ann, agent, bot, projectId, trips, nodeId, folder, backend, outside, during, repo, push, manifest },
    first: newest,
    goLive: (buildId: string | null) => publish(w, ann, projectId as ProjectId, nodeId, buildId),
    overview: () => overview(w, ann.session, projectId, nodeId),
    async agree() {
      const { versions } = await overview(w, ann.session, projectId, nodeId)
      const [c] = versions[0]?.connects ?? []
      if (c) await w.ok(ann.session, 'apps.agree_connection', { projectId, nodeId, name: c.name, detail: c.detail })
    },
    async rows(): Promise<string[]> {
      const { rows } = await w.ok<{ rows: { cells: { 名稱?: string } }[] }>(ann.session, 'database.query', {
        projectId,
        nodeId: trips,
      })
      return rows.map((r) => r.cells.名稱 ?? '')
    },
  }
  await x.agree()
  await x.goLive(newest.buildId)
  return x
}
export type AppRuns = Awaited<ReturnType<typeof setupAppRuns>>

export async function until(holds: () => boolean | Promise<boolean>) {
  for (let n = 0; !(await holds()); n++) {
    if (n > 500) throw new Error('it never happened')
    await Bun.sleep(10)
  }
}
