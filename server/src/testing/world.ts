import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { FileLimits } from '../actions/files'
import { writeMetaFor } from '../actions/services'
import { createMcpServer } from '../adapters/mcp'
import { selectTools } from '../adapters/mcp-groups'
import { type Aina, openAina, type SiteOptions } from '../app'
import { type Client as Browser, sessionFromLogin, startLogin } from '../auth/logins'
import { agentSessionFromToken } from '../auth/session'
import type { SsoConfig } from '../auth/sso'
import { issueAgentToken } from '../auth/tokens'
import { commit } from '../changes/committer'
import type { AgentAccess, GrantRole } from '../core/access'
import type { Session, Via } from '../core/actor'
import type { Outcome } from '../core/errors'
import { type AgentId, type NodeId, newId, type ProjectId, type UserId } from '../core/ids'
import { nodesTable } from '../core/nodes'
import { quickDb } from './quick-db'
import { tempDir } from './tmp'

export type TestUser = { readonly id: UserId; readonly session: Session }
export type TestAgent = { readonly id: AgentId; readonly owner: UserId }

export type WorldOptions = Omit<SiteOptions, 'given' | 'reserveBytes'> & {
  origins?: readonly string[]
  sso?: SsoConfig
  fileLimits?: Partial<FileLimits>
}
/** What a test sets, as an admin or the environment would have written it. */
function siteOf({ origins, sso, fileLimits = {}, ...rest }: WorldOptions): SiteOptions {
  const { maxFileBytes, maxProjectBytes, reserveBytes } = fileLimits
  const mb = (bytes: number) => String(bytes / 1024 ** 2)
  return {
    ...rest,
    ...(reserveBytes === undefined ? {} : { reserveBytes }),
    given: {
      ...(origins ? { origins: origins.join(',') } : {}),
      ...(sso
        ? {
            'sso.issuer': sso.issuer,
            'sso.client_id': sso.clientId,
            'sso.client_secret': sso.clientSecret ?? '',
            'sso.name': sso.name,
            'sso.group': sso.group ?? '',
            'sso.admin_group': sso.adminGroup ?? '',
          }
        : {}),
      ...(maxFileBytes === undefined ? {} : { 'files.max_mb': mb(maxFileBytes) }),
      ...(maxProjectBytes === undefined ? {} : { 'files.project_mb': mb(maxProjectBytes) }),
    },
  }
}

/** Long enough for the terminal and the browser to have looked after what runs a few times. */
export const someSweeps = () => Bun.sleep(250)

/**
 * Real Aina minus the network: a temp data dir with real aina.db, data.db and log.db files, the real
 * gate, committer and outbox. Sessions come from the same auth functions the adapters use.
 */
export function createWorld(dir: string = tempDir('aina-world'), options: WorldOptions = {}) {
  const site = { openDb: quickDb, sweepMs: 50, ...siteOf(options) }
  let aina: Aina = openAina(dir, site)
  const web: Via = { kind: 'web' }

  const bearer = new Map<string, Session>()
  let users = 0
  const actionByName = (name: string) => {
    const def = aina.registry.byName(name)
    if (!def) throw new Error(`no action ${name}`)
    return def
  }

  const world = {
    dir,
    get aina() {
      return aina
    },
    /**
     * With the `id` of someone in an earlier world, work done apart from the server finds the process that one
     * left warm (isolate/pool.ts), which saves a third of a second.
     */
    user(name: string, opts: { admin?: boolean; username?: string; id?: UserId } = {}): TestUser {
      users += 1
      const id = aina.aina.createUser({
        ...(opts.id ? { id: opts.id } : {}),
        username: opts.username ?? `user${users}`,
        name,
        isAdmin: opts.admin ?? false,
      })
      return { id, session: world.humanSession(id) }
    },
    /** Starts a real login, as a redeemed link would, and returns its cookie secret. */
    login(userId: UserId, client: Browser = { userAgent: 'test', ip: null, devices: [] }): string {
      return startLogin(aina.aina, userId, { kind: 'link' }, client)
    },
    /** A Session from a fresh real login. */
    humanSession(userId: UserId, via: Via = web): Session {
      const s = sessionFromLogin(aina.aina, world.login(userId), via)
      if (!s) throw new Error(`no active user ${userId}`)
      return s
    },
    agent(owner: TestUser, name: string): TestAgent {
      return { id: aina.aina.createAgent({ owner: owner.id, name }), owner: owner.id }
    },
    /** What a person chose for one agent in one project. */
    letAgent(agent: TestAgent, project: ProjectId, access: AgentAccess): void {
      aina.aina.setAgentProject(agent.id, project, access)
    },
    /** What this person lets agents do in the project, 'write' until something else is said. */
    letAgents(user: TestUser, project: ProjectId, access: AgentAccess): void {
      aina.aina.setAgentAccess(user.id, project, access)
    },
    agentToken(agent: TestAgent, opts: { projects?: ProjectId[] } = {}): string {
      return issueAgentToken(aina.aina, agent.id, opts.projects ? { projects: opts.projects } : {}).token
    },
    agentSession(agent: TestAgent, opts: { projects?: ProjectId[] } = {}): Session {
      const s = agentSessionFromToken(aina.aina, world.agentToken(agent, opts), { kind: 'mcp' })
      if (!s) throw new Error('token did not authenticate')
      return s
    },
    async createProject(owner: TestUser | Session, name = '旅行安排'): Promise<ProjectId> {
      const session = 'session' in owner ? owner.session : owner
      const p = await world.ok<{ id: ProjectId }>(session, 'projects.create', { name, reason: '測試' })
      return p.id
    },
    grant(user: TestUser, project: ProjectId, role: GrantRole, by: TestUser): void {
      aina.aina.setGrant(user.id, project, role, by.id)
    },
    /** Calls an action the way every adapter does, through invoke. */
    invoke(session: Session, action: string, input: unknown): Promise<Outcome<unknown>> {
      return aina.invoke(actionByName(action), session, input)
    },
    /** Same, and fails the test unless it succeeds. */
    async ok<T = unknown>(session: Session, action: string, input: unknown): Promise<T> {
      const r = await world.invoke(session, action, input)
      if (!r.ok) throw new Error(`${action} failed: ${JSON.stringify(r.error)}`)
      return r.value as T
    },
    /** POST /api/actions/<name> through the real Hono app, without a network. */
    async http(session: Session, action: string, input: unknown): Promise<{ status: number; body: string }> {
      const token = `test_${newId.token()}`
      bearer.set(token, session)
      const app = aina.http({
        authenticate: (req) => bearer.get(req.headers.get('authorization')?.replace(/^Bearer /, '') ?? '') ?? null,
      })
      const res = await app.request(`${aina.siteUrl()}/api/actions/${action}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(input),
      })
      return { status: res.status, body: await res.text() }
    },
    /** An MCP client connected to this session's tool table over the SDK's in-memory transport. */
    async mcp(session: Session, groups = '') {
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
      const asked = selectTools([groups])
      if ('unknown' in asked) throw new Error(`no group ${asked.unknown}`)
      const deps = { registry: aina.registry, invoke: aina.invoke, visible: aina.visible }
      const server = createMcpServer(deps, session, asked.selection)
      await server.connect(serverSide)
      const client = new Client({ name: 'test', version: '0.0.0' })
      await client.connect(clientSide)
      return {
        async list() {
          return (await client.listTools()).tools
        },
        async tools(): Promise<string[]> {
          return (await client.listTools()).tools.map((t) => t.name)
        },
        async call(
          tool: string,
          args: Record<string, unknown>,
        ): Promise<{
          isError: boolean
          text: string
          images: { mimeType: string; data: string }[]
        }> {
          const r = await client.callTool({ name: tool, arguments: args })
          const content = r.content as (
            | { type: 'text'; text: string }
            | { type: 'image'; mimeType: string; data: string }
          )[]
          const images = content.flatMap((c) => (c.type === 'image' ? [{ mimeType: c.mimeType, data: c.data }] : []))
          const [first] = content
          return { isError: r.isError === true, text: first?.type === 'text' ? first.text : '', images }
        },
        async close() {
          await client.close()
          await server.close()
        },
      }
    },
    /** Marks a node agent_hidden. No action does this any more (docs/decisions/06). */
    hide(owner: TestUser, projectId: ProjectId, nodeId: NodeId | string, hidden = true): void {
      const h = aina.gate.open(owner.session, projectId, { mode: 'write', role: 'use' })
      if (!h.ok) throw new Error(`hide: ${h.error.code}`)
      const meta = writeMetaFor(aina.aina, owner.session, 'test.hide', {})
      commit(h.value, meta, 'unchecked', (tx) =>
        tx.put(nodesTable, { ...tx.node(nodeId as NodeId), agent_hidden: hidden ? 1 : 0 }),
      )
    },
    unknownProjectId: () => newId.project(),
    unknownNodeId: () => newId.node(),
    openCount: (p: ProjectId) => aina.stores.openCount(p),
    /** Closes every connection and opens the same data dir again, as a restart would. */
    reopen(): void {
      aina.close()
      aina = openAina(dir, site)
    },
    close(): void {
      aina.close()
    },
  }
  return world
}

export type World = ReturnType<typeof createWorld>

/**
 * The history as whoever asks can have it: people the whole rows; an agent all it can learn, which is each
 * change `list_changes` lists, asked for in full.
 */
export async function everyChange(w: World, session: Session, projectId: ProjectId) {
  // biome-ignore lint/suspicious/noExplicitAny: each test says what it reads of an entry
  type Page = { changes: any[]; next?: string }
  if (session.actor.kind === 'human') return w.ok<Page>(session, 'history.read_changes', { projectId, limit: 500 })
  const all = async (input: object) => {
    const found: Page['changes'] = []
    let cursor: string | undefined
    do {
      const page = await w.ok<Page>(session, 'history.list_changes', { projectId, ...input, cursor })
      found.push(...page.changes)
      cursor = page.next
    } while (cursor)
    return found
  }
  const changes: Page['changes'] = []
  for (const { id } of await all({ limit: 500 })) changes.push(...(await all({ changeId: id })))
  return { changes }
}
