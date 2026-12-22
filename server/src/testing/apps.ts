import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { SiteOptions } from '../app'
import type { AppOverview } from '../apps/service'
import type { Session } from '../core/actor'
import type { NodeId, ProjectId } from '../core/ids'
import { tempDir } from './tmp'
import { createWorld, type TestUser, type World } from './world'

/** A world with a real HTTP server on a port of its own, for real git clients and app addresses. */
export function serveWorld(site: SiteOptions = {}) {
  const probe = Bun.serve({ port: 0, fetch: () => new Response() })
  const port = probe.port ?? 0
  void probe.stop(true)
  let ahead = 0
  const world = createWorld(tempDir('aina-apps'), { port, now: () => new Date(Date.now() + ahead), ...site })
  let app = world.aina.http({ port })
  const server = Bun.serve({ port, idleTimeout: 60, fetch: (r) => app.fetch(r) })
  const address = `http://localhost:${port}`
  return {
    world,
    port,
    site: address,
    /** Lets time pass. */
    advance(ms: number) {
      ahead += ms
    },
    /** As a restart would: the same data folder, opened again. */
    restart() {
      world.reopen()
      app = world.aina.http({ port })
    },
    async close() {
      await server.stop(true)
      world.close()
    },
    /** One request to whatever address `url` names, over a connection to this server. */
    fetch(url: string, init: RequestInit = {}): Promise<Response> {
      const u = new URL(url)
      const headers = new Headers(init.headers)
      headers.set('host', u.host)
      return fetch(`${address}${u.pathname}${u.search}`, { redirect: 'manual', ...init, headers })
    },
  }
}
export type ServedWorld = ReturnType<typeof serveWorld>

const clean = {
  PATH: process.env.PATH ?? '',
  HOME: '/nonexistent',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: 'Agent',
  GIT_AUTHOR_EMAIL: 'agent@example.test',
  GIT_COMMITTER_NAME: 'Agent',
  GIT_COMMITTER_EMAIL: 'agent@example.test',
}
export type Ran = { readonly code: number; readonly out: string }

/** The agent's own git, on its own computer. Not the server's: it runs with ordinary settings. */
export async function runGit(cwd: string, args: readonly string[], stdin?: string): Promise<Ran> {
  const proc = Bun.spawn(['git', ...args], {
    cwd,
    env: clean,
    stdin: stdin === undefined ? 'ignore' : Buffer.from(stdin),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return { code, out: out + err }
}

/** A clone of a project's repo on an agent's computer. */
export async function checkout(s: ServedWorld, project: ProjectId | string, token: string) {
  const dir = join(tempDir('aina-clone'), 'repo')
  const url = `http://agent:${token}@localhost:${s.port}/git/${project}.git`
  const cloned = await runGit(dirname(dir), ['clone', '-q', url, dir])
  if (cloned.code !== 0) throw new Error(cloned.out)
  return {
    dir,
    url,
    git: (...args: string[]) => runGit(dir, args),
    write(files: Record<string, string | Uint8Array>) {
      for (const [path, content] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, path)), { recursive: true })
        writeFileSync(join(dir, path), content)
      }
    },
    /** Commits everything and pushes. */
    async push(message = '改畫面', ...more: string[]): Promise<Ran> {
      await runGit(dir, ['add', '-A'])
      const done = await runGit(dir, ['commit', '-qm', message])
      if (done.code !== 0) throw new Error(done.out)
      return runGit(dir, ['push', ...(more.length ? more : ['origin', 'main'])])
    },
  }
}
export type Checkout = Awaited<ReturnType<typeof checkout>>

export async function createNode(w: World, session: Session, projectId: ProjectId, kind: string, title: string) {
  const { basis } = await w.ok<{ basis: number }>(session, 'projects.get', { projectId })
  const input = { projectId, basis, parentId: null, kind, title, reason: '測試' }
  return (await w.ok<{ id: NodeId }>(session, 'tree.create_node', input)).id
}
export const overview = (w: World, session: Session, projectId: ProjectId, nodeId: NodeId) =>
  w.ok<AppOverview>(session, 'apps.get', { projectId, nodeId })

export async function publish(w: World, owner: TestUser, projectId: ProjectId, nodeId: NodeId, buildId: string | null) {
  const { basis } = await w.ok<{ basis: number }>(owner.session, 'projects.get', { projectId })
  return w.invoke(owner.session, 'apps.publish', { projectId, nodeId, basis, buildId })
}

/** Where an answer sends the browser: a redirect, or a page that goes on by itself. */
export async function onward(res: Response): Promise<string | null> {
  const page = await res.clone().text()
  const refresh = page.match(/http-equiv="refresh" content="0;url=([^"]+)"/)?.[1]
  return res.headers.get('location') ?? refresh?.replaceAll('&amp;', '&') ?? null
}

/** A person's browser at an app's address: it logs in through Aina the way a real one is sent. */
export function visitor(s: ServedWorld, loginSecret: string | null) {
  const jars = new Map<string, Map<string, string>>([
    [`localhost:${s.port}`, new Map(loginSecret ? [['aina_login', loginSecret]] : [])],
  ])
  const jar = (host: string) => jars.get(host) ?? jars.set(host, new Map()).get(host) ?? new Map<string, string>()
  async function request(url: string, init: RequestInit = {}): Promise<Response> {
    const { host } = new URL(url)
    const headers = new Headers(init.headers)
    headers.set('cookie', [...jar(host)].map(([k, v]) => `${k}=${v}`).join('; '))
    if (!headers.has('accept')) headers.set('accept', 'text/html')
    const res = await s.fetch(url, { ...init, headers })
    for (const c of res.headers.getSetCookie()) {
      const [name = '', value = ''] = (c.split(';')[0] ?? '').split('=')
      if (/max-age=0(;|$)/i.test(c)) jar(host).delete(name)
      else jar(host).set(name, value)
    }
    return res
  }
  return {
    request,
    cookies: (host: string) => jar(host),
    /** Follows redirects like a browser. */
    async open(url: string): Promise<{ url: string; status: number; body: string; headers: Headers }> {
      let at = url
      for (let i = 0; i < 10; i++) {
        const res = await request(at)
        const to = await onward(res)
        if (!to) return { url: at, status: res.status, body: await res.text(), headers: res.headers }
        at = new URL(to, at).href
      }
      throw new Error(`too many redirects from ${url}`)
    },
    api(origin: string, action: string, input: unknown, headers: Record<string, string> = {}) {
      return request(`${origin}/_aina/api/${action}`, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json', accept: 'application/json', ...headers },
        body: JSON.stringify(input),
      })
    },
  }
}
