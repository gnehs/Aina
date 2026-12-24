import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { serveStatic } from '@hono/bun'
import { exampleOf } from '../actions/define'
import { type Language, languages } from '../core/languages'
import { inLanguage, translatedAmong } from '../core/speaking'
import { text } from '../core/text'
import { registry } from '../registry'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import type { TestUser } from '../testing/world'
import { createWorld } from '../testing/world'
import { webApp } from './static'

afterEach(cleanupTempDirs)

const inEach = (word: () => string) => Object.fromEntries(languages.map((l) => [l, inLanguage(l, word)]))
const basisMissing = inEach(() => text.issues.required)
const notFound = inEach(() => text.errors.notFound)

const strange: { readonly [l in Language]?: RegExp } = { en: /[\u3040-\u30ff\u3400-\u9fff]/, 'zh-CN': /[單訂稱會]/ }
const inExamples = translatedAmong(text.examples)
const leaves = (words: object): string[] =>
  Object.keys(words).flatMap((key) => {
    const word: unknown = Reflect.get(words, key)
    return typeof word === 'string' ? [word] : leaves(word as object)
  })

function site(env: Record<string, string> = {}) {
  const w = createWorld(undefined, { env })
  const root = tempDir('aina-dist')
  mkdirSync(join(root, 'assets'))
  for (const l of languages)
    writeFileSync(join(root, l === 'zh-TW' ? 'index.html' : `index.${l}.html`), `<html lang="${l}">`)
  const app = w.aina.http({ staticFiles: webApp(serveStatic, root) })
  const at = w.aina.siteUrl()
  const choose = (who: TestUser, language: Language | null) =>
    w.ok(who.session, 'account.update_profile', { displayName: 'x', timezone: 'UTC', language })
  const cookies = new Map<TestUser, string>()
  const cookieOf = (who: TestUser) => {
    const made = cookies.get(who) ?? `aina_login=${w.login(who.id)}`
    cookies.set(who, made)
    return made
  }
  const page = async (path: string, accept: string, who?: TestUser) => {
    const r = await app.request(at + path, {
      headers: { 'accept-language': accept, ...(who ? { cookie: cookieOf(who) } : {}) },
    })
    return {
      status: r.status,
      lang: r.headers.get('content-language'),
      vary: r.headers.get('vary') ?? '',
      body: await r.text(),
    }
  }
  const act = async (who: TestUser, action: string, input: unknown, accept: string) => {
    const r = await app.request(`${at}/api/actions/${action}`, {
      method: 'POST',
      headers: { origin: at, cookie: cookieOf(who), 'accept-language': accept, 'content-type': 'application/json' },
      body: JSON.stringify(input),
    })
    return r.text()
  }
  const mcp = async (token: string, method: string, params: object, accept = 'ja') => {
    const r = await app.request(`${at}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'accept-language': accept,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
    return r.text()
  }
  return { w, page, act, mcp, choose }
}

test('one server answers people of several languages at once, each in their own', async () => {
  const s = site()
  const people = await Promise.all(
    languages.map(async (language) => {
      const who = s.w.user(language)
      await s.choose(who, language)
      return { who, language }
    }),
  )
  const missing = { projectId: 'prj_01J00000000000000000000000' }
  const asked = Array.from({ length: 100 }, (_, n) =>
    people.map(async ({ who, language }) => {
      await Bun.sleep((n * 7) % 5)
      // The browser asks for another one on purpose: what somebody chose wins.
      const said =
        n % 2 ? await s.act(who, 'projects.get', missing, 'ja') : await s.act(who, 'projects.create', {}, 'en')
      const own = (n % 2 ? notFound : basisMissing)[language] ?? ''
      return said.includes(JSON.stringify(own).slice(1, -1)) ? null : [language, said]
    }),
  )
  expect((await Promise.all(asked.flat())).filter(Boolean)).toEqual([])
})

test('the page comes in the language someone chose, else the browser’s, else the server’s', async () => {
  const s = site()
  const ann = s.w.user('ann')
  expect(await s.page('/', 'en-GB,en;q=0.9', ann)).toMatchObject({ lang: 'en', body: '<html lang="en">' })
  await s.choose(ann, 'ja')
  const own = await s.page('/p/prj_1', 'en', ann)
  expect(own).toMatchObject({ lang: 'ja', body: '<html lang="ja">' })
  // A cache in front must not hand one person's page to the next.
  expect(own.vary).toContain('Accept-Language')
  expect(own.vary).toContain('Cookie')
  await s.choose(ann, null)
  expect((await s.page('/', 'en', ann)).lang).toBe('en')
  expect((await s.page('/', 'fr')).lang).toBe('zh-TW')
  expect((await site({ AINA_LANGUAGE: 'en' }).page('/', 'fr')).lang).toBe('en')
})

test('the pages before anyone is logged in go by the browser, whole', async () => {
  const s = site()
  for (const l of languages) {
    const { body, lang } = await s.page('/auth/login/nothing', l)
    expect([lang, body.includes(`<html lang="${l}">`)]).toEqual([l, true])
    expect(body).toContain(inLanguage(l, () => text.auth.linkInvalidTitle))
    expect((await s.page(`/auth/page.js?l=${l}`, 'fr')).body).toContain(inLanguage(l, () => text.auth.networkError))
  }
})

test('what an agent reads is in its person’s language, wherever it connects from', async () => {
  const s = site()
  const ann = s.w.user('ann')
  const token = s.w.agentToken(s.w.agent(ann, 'bot'))
  const summary = (l: Language) => inLanguage(l, () => text.actions.listProjects)
  const list = () => s.mcp(token, 'tools/list', {})
  // Never chosen: the server's, not the one its connection asks for.
  expect(await list()).toContain(JSON.stringify(summary('zh-TW')))
  await s.choose(ann, 'en')
  const tools = await list()
  expect(tools).toContain(JSON.stringify(summary('en')))
  expect(tools.replaceAll(/"default":"[^"]*"/g, '').match(/[\u3400-\u9fff]+/g)).toBeNull()
  const call = await s.mcp(token, 'tools/call', {
    name: 'get_project',
    arguments: { projectId: 'prj_01J00000000000000000000000' },
  })
  expect(call).toContain(notFound.en ?? '-')
})

test('the example that comes with a refusal is in the language of whoever is told', () => {
  for (const l of languages) {
    const examples = inLanguage(l, () => registry.actions.map((def) => [def.name, JSON.stringify(exampleOf(def))]))
    expect(examples.filter(([, said]) => strange[l]?.test(said ?? ''))).toEqual([])
    // One word of theirs that stands for two things would come out as either.
    const words = inLanguage('zh-TW', () => leaves(text.examples))
    expect(words.map((word) => inLanguage(l, () => inExamples(word)))).toEqual(
      inLanguage(l, () => leaves(text.examples)),
    )
    expect(inLanguage(l, () => text.examples.tab === text.sheet.firstTab)).toBe(true)
  }
})

test('the history is read in each reader’s language, also what someone wrote in another', async () => {
  const s = site()
  const [ann, jun] = [s.w.user('ann'), s.w.user('jun')]
  const project = await s.w.createProject(ann)
  s.w.grant(jun, project, 'use', ann)
  await s.choose(ann, 'en')
  await s.choose(jun, 'ja')
  const node = await s.w.ok<{ id: string }>(ann.session, 'tree.create_node', {
    ...{ projectId: project, parentId: null, kind: 'database', title: 'Trip' },
    basis: 0,
  })
  const schema = await s.w.ok<{ basis: number }>(ann.session, 'database.query', {
    projectId: project,
    nodeId: node.id,
  })
  await s.w.ok(ann.session, 'database.change_schema', {
    ...{ projectId: project, nodeId: node.id, basis: schema.basis },
    ops: [{ op: 'add', name: 'Cost', type: 'number' }],
  })
  const read = async (who: TestUser) =>
    JSON.stringify(await s.w.ok(who.session, 'history.recent', { projectId: project, limit: 5 }))
  const added = (l: Language) => inLanguage(l, () => text.database.describe.add('Cost', text.database.types.number))
  expect(await read(ann)).toContain(added('en').replaceAll('"', '\\"'))
  expect(await read(jun)).toContain(added('ja'))
})

test('rows sort in the order of their reader’s language', async () => {
  const s = site()
  const ann = s.w.user('ann')
  const projectId = await s.w.createProject(ann)
  const { basis } = await s.w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })
  const node = await s.w.ok<{ id: string }>(ann.session, 'tree.create_node', {
    ...{ projectId, basis, parentId: null, kind: 'database', title: 'Trip' },
  })
  const query = (input: object = {}) =>
    s.w.ok<{ basis: number; columns: { name: string }[]; rows: { cells: Record<string, string> }[] }>(
      ann.session,
      'database.query',
      { projectId, nodeId: node.id, ...input },
    )
  const made = await query()
  const name = made.columns[0]?.name ?? ''
  await s.w.ok(ann.session, 'database.write_rows', {
    ...{ projectId, nodeId: node.id, basis: made.basis },
    rows: [{ cells: { [name]: '北' } }, { cells: { [name]: '上' } }],
  })
  const sorted = async (l: Language) => {
    await s.choose(ann, l)
    return (await query({ sort: [{ column: name }] })).rows.map((r) => r.cells[name])
  }
  // 上 has fewer strokes than 北, and comes after it by sound.
  expect(await sorted('zh-TW')).toEqual(['上', '北'])
  expect(await sorted('zh-CN')).toEqual(['北', '上'])
})
