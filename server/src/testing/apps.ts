import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { LiveHandler } from '../adapters/live'
import { builds } from '../apps/builds'
import type { AppOverview } from '../apps/service'
import { fileSignature, mapSignature, type PageKeys } from '../auth/apps'
import type { ActorSnapshot, Session } from '../core/actor'
import type { AccessLevel } from '../core/apps'
import type { NodeId, ProjectId } from '../core/ids'
import type { ProjectStore } from '../store/project-store'
import { tempDir } from './tmp'
import { createWorld, type TestUser, type World, type WorldOptions } from './world'

/**
 * A world with a real HTTP server on a port of its own, for real git clients and app addresses. `alsoAt`:
 * another address it is opened at.
 */
export function serveWorld({ alsoAt, ...site }: WorldOptions & { alsoAt?: string } = {}, dir = tempDir('aina-apps')) {
  const probe = Bun.serve({ port: 0, fetch: () => new Response() })
  const port = probe.port ?? 0
  void probe.stop(true)
  let ahead = 0
  const address = `http://localhost:${port}`
  const origins = alsoAt ? { origins: [address, alsoAt] } : {}
  const world = createWorld(dir, { port, now: () => new Date(Date.now() + ahead), ...origins, ...site })
  let app = world.aina.http({ port })
  const server = Bun.serve({
    port,
    // As in the images. Otherwise Bun prints every answer Aina breaks off on purpose, and GitHub shows it as an error.
    development: false,
    idleTimeout: 60,
    fetch: (request, bun) =>
      app.fetch(request, {
        requestIP: (r: Request) => bun.requestIP(r),
        upgrade: (data: LiveHandler, protocol?: string) =>
          bun.upgrade(request, { data, headers: protocol ? { 'sec-websocket-protocol': protocol } : {} }),
      }),
    websocket: {
      data: {} as LiveHandler,
      open: (ws) => ws.data.open(ws),
      message: (ws, data) => ws.data.message(data),
      close: (ws) => ws.data.close(),
    },
  })
  return {
    world,
    port,
    site: address,
    now: () => Date.now() + ahead,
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
export async function runGit(
  cwd: string,
  args: readonly string[],
  stdin?: string,
  env: Record<string, string> = {},
): Promise<Ran> {
  const proc = Bun.spawn(['git', ...args], {
    cwd,
    env: { ...clean, ...env },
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
  const git = (...args: string[]) => runGit(dir, args)
  const mainIn = (gitDir: string) => {
    const ref = join(gitDir, 'refs/heads/main')
    return existsSync(ref) ? readFileSync(ref, 'utf8') : null
  }
  return {
    dir,
    url,
    git,
    /** Pulls what others pushed, and Aina itself. When there is nothing new git is not asked, which takes it a while. */
    async catchUp(): Promise<void> {
      const here = mainIn(join(dir, '.git'))
      if (here !== null && here === mainIn(join(s.world.dir, 'projects', project, 'app.git'))) return
      const pulled = await git('pull', '-q', '--rebase')
      if (pulled.code !== 0) throw new Error(pulled.out)
    },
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
const nobody: ActorSnapshot = { kind: 'automation', source: 'test', authorizedBy: 'platform' }
/** A version as `builds.add` leaves it. `says` becomes the page's title, and all have the same styles; `server`: it has one. */
export function addVersion(store: ProjectStore, nodeId: NodeId, says: string, server = false) {
  const script = `document.title = ${JSON.stringify(says)}`
  const program = `const app = { fetch: () => new Response(${JSON.stringify(says)}) }\nexport {\n  app as default\n};\n`
  const build = builds.add(
    store,
    { nodeId, input: says, commit: 'c', message: says, by: nobody, at: new Date().toISOString() },
    {
      files: [
        { path: 'app-ABCDEFGH.js', base64: Buffer.from(script).toString('base64') },
        { path: 'app-ABCDEFGH.css', base64: Buffer.from('b { color: red }').toString('base64') },
      ],
      map: '{}',
      server: server ? { code: says, source: program, map: '{}' } : null,
      manifest: { read: [], write: [], files: false, sites: [] },
      ownCover: null,
      packages: [],
      notices: [],
    },
  )
  return { id: build.id, number: build.number ?? 0 }
}
/**
 * Leaves the version `ready` as one built before aina.json had to have a look: of the source that `failed`
 * tried, which has none, and with none in what it declares. That is how a server finds it after an update.
 */
export function builtBeforeLooks(store: ProjectStore, ready: string, failed: string): void {
  store.log.run(
    `UPDATE app_builds SET manifest = json_remove(manifest, '$.look'),
       (input, commit_sha) = (SELECT input, commit_sha FROM app_builds WHERE id = ?) WHERE id = ?`,
    [failed, ready],
  )
  store.log.run('DELETE FROM app_builds WHERE id = ?', [failed])
}

export const overview = (w: World, session: Session, projectId: ProjectId, nodeId: NodeId) =>
  w.ok<AppOverview>(session, 'apps.get', { projectId, nodeId })

export async function publish(w: World, owner: TestUser, projectId: ProjectId, nodeId: NodeId, buildId: string | null) {
  const { basis } = await w.ok<{ basis: number }>(owner.session, 'projects.get', { projectId })
  return w.invoke(owner.session, 'apps.publish', { projectId, nodeId, basis, buildId })
}

/**
 * Deletes the restore points made before each version went live, as time does within a month. Until then they
 * keep the versions they have live.
 */
export async function dropPointsBefore(w: World, owner: TestUser, projectId: ProjectId): Promise<void> {
  const { points } = await w.ok<{ points: { id: string; cause: string }[] }>(
    owner.session,
    'timemachine.list_restore_points',
    { projectId },
  )
  for (const { id } of points.filter((p) => p.cause === 'before_publish')) {
    await w.ok(owner.session, 'timemachine.delete_restore_point', { projectId, pointId: id })
  }
}

/** The owner opens the app to these people, having seen what its live version reads. */
export async function openTo(
  w: World,
  owner: TestUser,
  projectId: ProjectId,
  nodeId: NodeId,
  level: AccessLevel,
): Promise<AppOverview['access']> {
  const { live, access } = await overview(w, owner.session, projectId, nodeId)
  const seen = { buildId: live?.buildId ?? null, shown: access.exposes.map((x) => x.id) }
  await w.ok(owner.session, 'apps.set_access', { projectId, nodeId, level, ...seen })
  return (await overview(w, owner.session, projectId, nodeId)).access
}

/** Where an answer sends the browser: a redirect, or a page that goes on by itself. */
export async function onward(res: Response): Promise<string | null> {
  const page = await res.clone().text()
  const refresh = page.match(/http-equiv="refresh" content="0;url=([^"]+)"/)?.[1]
  return res.headers.get('location') ?? refresh?.replaceAll('&amp;', '&') ?? null
}

/** What a browser says of a request, by where it comes from. */
export const says = {
  /** Someone typed the address or followed a link. */
  opening: { 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'none' },
  /** Aina's page, or the page around an app, puts it in a frame. */
  framing: { 'sec-fetch-dest': 'iframe', 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'same-origin' },
  /** The app in that frame goes somewhere by itself. */
  moving: { 'sec-fetch-dest': 'iframe', 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'cross-site' },
  /** The app's script asks for something. */
  asking: { origin: 'null', 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'cross-site' },
} as const

type Meta = PageKeys & { readonly base: string; readonly now: number }
const unescaped = (s: string) => s.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&')

/** What a page of an app was given to work with. */
export function metaOf(body: string): Meta | null {
  const content = body.match(/<meta name="aina-app" content="([^"]+)">/)?.[1]
  return content ? (JSON.parse(unescaped(content)) as Meta) : null
}

/** A person's browser. It keeps Aina's login cookie, and sends it where a browser would. */
export function visitor(s: ServedWorld, loginSecret: string | null) {
  const cookie = loginSecret ? { cookie: `aina_login=${loginSecret}` } : undefined
  const request = (url: string, init: RequestInit = {}) =>
    s.fetch(new URL(url, s.site).href, { ...init, headers: { ...cookie, ...(init.headers as Record<string, string>) } })
  return {
    request,
    /** The app's page as it stands in a frame, and what its script can do from there. */
    async open(url: string) {
      const res = await request(url, { headers: says.framing })
      const body = await res.text()
      const meta = metaOf(body)
      let token = meta?.token ?? 'none'
      const base = meta?.base ?? new URL(url, s.site).pathname
      /** No cookie: a page with no origin does not send one. */
      const ask = (path: string, init: RequestInit = {}) =>
        s.fetch(new URL(`${base}_aina/${path}`, s.site).href, {
          ...init,
          headers: { ...says.asking, authorization: `Bearer ${token}`, ...(init.headers as Record<string, string>) },
        })
      return {
        status: res.status,
        headers: res.headers,
        body,
        meta,
        base,
        ask,
        api: (action: string, input: unknown, headers: Record<string, string> = {}) =>
          ask(`api/${action}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...headers },
            body: JSON.stringify(input),
          }),
        /** As the SDK sends what is small: plain text with the token in its first line, and no header of its own. */
        tell: (path: string, input?: unknown, { by = token, ...init }: RequestInit & { by?: string } = {}) =>
          s.fetch(new URL(`${base}_aina/${path}`, s.site).href, {
            method: 'POST',
            body: `${by}\n${input === undefined ? '' : JSON.stringify(input)}`,
            headers: { ...says.asking, 'content-type': 'text/plain;charset=UTF-8' },
            ...init,
          }),
        async renew(): Promise<number> {
          const r = await ask('renew', { method: 'POST' })
          if (r.ok) token = ((await r.json()) as { value: PageKeys }).value.token
          return r.status
        },
        /** One of the app's own files, as its page names it. */
        file: (path: string, headers: Record<string, string> = says.asking) =>
          s.fetch(new URL(path, s.site).href, { headers }),
        script: () => body.match(/src="([^"]+\/app-[A-Z0-9]+\.js)"/)?.[1] ?? '',
        /** The signed address of a declared map, as the SDK makes it. */
        mapUrl(name: string, until = (meta?.now ?? 0) + 30 * 60_000) {
          const mac = mapSignature(meta?.fileKey ?? '', name, until)
          return `${s.site}${base}_aina/map/${meta?.page}/${until}/${mac}/${name}`
        },
        /** The signed address of a file in the library, as the SDK makes it. */
        fileUrl(id: string, version: number, until = (meta?.now ?? 0) + 30 * 60_000) {
          const mac = fileSignature(meta?.fileKey ?? '', id, version, until)
          return `${s.site}${base}_aina/file/${meta?.page}/${until}/${mac}/${id}/${version}`
        },
      }
    },
  }
}
export type OpenedApp = Awaited<ReturnType<ReturnType<typeof visitor>['open']>>
