/** An Aina with a clock the test moves and another service on this machine for it to talk to. */
import type { SiteOptions } from '../app'
import type { Session } from '../core/actor'
import type { ProjectId } from '../core/ids'
import { createReceiver } from './receiver'
import { createWorld } from './world'

type SetBy = { kind: string; name: string; owner: { id: string; name: string } | null }
export type RunView = {
  id: string
  source: string
  by: SetBy | null
  state: string
  late: boolean
  times: number
  attempts: number
  status: number | null
  scheduledFor: string | null
  problem: { code: string; message: string } | null
}
export type TriggerView = {
  id: string
  name: string
  url: string | null
  paused: string | null
  siteWanted: string | null
  standing: { code: string } | null
  source: { kind: string; next?: string[] }
  savedBy: SetBy
  lastRun: RunView | null
}

export const second = 1_000
export const minute = 60 * second
export const hour = 60 * minute
export const day = 24 * hour

const opened: { stop(): void }[] = []
export function stopServices() {
  for (const s of opened.splice(0)) s.stop()
}

export async function setup(site: SiteOptions = {}) {
  // 08:00 on a Tuesday in Taipei.
  let t = Date.parse('2026-12-01T00:00:00Z')
  const service = createReceiver()
  opened.push(service)
  const names = ['svc.example.com', 'other.example.com']
  const w = createWorld(undefined, {
    now: () => new Date(t),
    outbound: {
      allowPrivate: names.map((n) => `${n}:${service.port}`),
      resolve: async () => ['127.0.0.1'],
    },
    ...site,
  })
  const ann = w.user('小安', { admin: true })
  const projectId = await w.createProject(ann)
  const agent = w.agent(ann, '小幫手')
  const bot = w.agentSession(agent)
  const reason = (s: Session) => (s.actor.kind === 'agent' ? { reason: '測試' } : {})

  const x = {
    ...{ w, ann, projectId, agent, bot, service },
    now: () => t,
    async round() {
      w.aina.automation.tick()
      await w.aina.automation.idle()
    },
    /** Moves the clock, then lets everything that is due happen. */
    async pass(ms: number) {
      t += ms
      await x.round()
    },
    skip(ms: number) {
      t += ms
    },
    url: (path = '/in', host = 'svc.example.com') => service.url(path, host),
    save: (s: Session, input: object, project: ProjectId = projectId) =>
      w.ok<TriggerView>(s, 'automation.save', { projectId: project, ...input, ...reason(s) }),
    call: (path = '/in', more: object = {}) => ({
      kind: 'call',
      method: 'POST',
      url: x.url(path),
      body: '{}',
      ...more,
    }),
    act: (s: Session, action: string, input: object = {}) =>
      w.ok(s, `automation.${action}`, { projectId, ...input, ...reason(s) }),
    list: async (s: Session = ann.session) =>
      (await w.ok<{ triggers: TriggerView[] }>(s, 'automation.list', { projectId })).triggers,
    one: async (id: string) => (await x.list()).find((v) => v.id === id),
    runs: async (triggerId: string) =>
      (await w.ok<{ runs: RunView[] }>(ann.session, 'automation.runs', { projectId, triggerId })).runs,
    /** What another service would send, over the real routes. */
    post(url: string | null, body: string, headers: Record<string, string> = {}) {
      return w.aina.http().request(url ?? '', { method: 'POST', body, headers })
    },
  }
  return x
}
export const daily = { kind: 'cron', cron: '0 9 * * *', timezone: 'Asia/Taipei' }
export const often = { kind: 'cron', cron: '* * * * *', timezone: 'Asia/Taipei' }
export const webhook = { kind: 'webhook' }
