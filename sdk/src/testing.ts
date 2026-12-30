/** The SDK as an app gets it, in a page a real server made, with as much of a browser as it needs. For tests only. */
import { ainaJson } from '../../server/src/testing/aina-json'
import { checkout, createNode, overview, publish, serveWorld, visitor } from '../../server/src/testing/apps'
import { filesClient } from '../../server/src/testing/files'
import { cleanupTempDirs } from '../../server/src/testing/tmp'

type Make = (kind: string, title: string) => Promise<string>

/** `nodes` makes what the app declares to write. */
export async function openPage(nodes: (make: Make) => Promise<Record<string, string>>) {
  const s = serveWorld()
  const w = s.world
  const ann = w.user('小安')
  const project = await w.createProject(ann, '京都')
  const agent = w.agent(ann, '寫的')
  const make: Make = (kind, title) => createNode(w, ann.session, project, kind, title)
  const ids = await nodes(make)
  const app = await createNode(w, ann.session, project, 'app', '甲')
  const { folder } = await overview(w, ann.session, project, app)
  const repo = await checkout(s, project, w.agentToken(agent))
  repo.write({
    [`${folder}/aina.json`]: ainaJson({ write: Object.values(ids) }),
    [`${folder}/src/main.tsx`]: 'document.title = "甲"',
  })
  const pushed = await repo.push()
  if (!pushed.out.includes('建置成功')) throw new Error(pushed.out)
  const { versions } = await overview(w, ann.session, project, app)
  await publish(w, ann, project, app, versions[0]?.buildId ?? null)
  const { live } = await overview(w, ann.session, project, app)
  const page = await visitor(s, w.login(ann.id)).open(live?.url ?? '')

  const real = globalThis.fetch
  /** What the page asked for since this was last emptied: `api/database.query`. */
  const asked: string[] = []
  /** Set to hold up requests, or to break them off. */
  const way: { before: ((what: string) => unknown) | null; after: ((what: string) => unknown) | null } = {
    before: null,
    after: null,
  }
  const document = Object.assign(new EventTarget(), {
    querySelector: () => ({ content: JSON.stringify(page.meta) }),
    visibilityState: 'visible',
    documentElement: { lang: 'zh-TW' },
  })
  Object.assign(globalThis, {
    document,
    async fetch(path: string, init: RequestInit = {}) {
      const headers = new Headers(init.headers)
      if (!headers.has('origin')) headers.set('origin', 'null')
      const what = path.split('/_aina/')[1] ?? path
      asked.push(what)
      await way.before?.(what)
      const answer = await real(new URL(path, s.site), { ...init, headers })
      await way.after?.(what)
      return answer
    },
  })
  // A page has the SDK for itself, and Bun keeps it from one test file to the next.
  for (const path of Object.keys(require.cache)) if (path.startsWith(import.meta.dir)) delete require.cache[path]
  return {
    s,
    ids,
    ann,
    project,
    asked,
    way,
    sdk: await import('./index'),
    /** 小安, in Aina herself. */
    person: filesClient(w, ann, project, s.site),
    /** The page goes out of sight, or comes back. */
    show(visible: boolean) {
      document.visibilityState = visible ? 'visible' : 'hidden'
      document.dispatchEvent(new Event('visibilitychange'))
    },
    async upload(name: string): Promise<string> {
      const started = await page.api('files.start_own_upload', { name, size: 1 })
      const { value } = (await started.json()) as { value: { uploadId: string } }
      const sent = await page.ask(`uploads/${value.uploadId}?offset=0`, { method: 'PUT', body: '1' })
      return ((await sent.json()) as { value: { id: string } }).value.id
    },
    async close() {
      Object.assign(globalThis, { document: undefined, fetch: real })
      await s.close()
      cleanupTempDirs()
    },
  }
}
export type OpenPage = Awaited<ReturnType<typeof openPage>>
