/**
 * Keeps the skills true: every tool, SDK name and class they mention exists, every tool call they show is
 * a valid one, every piece of code compiles against the real SDK, and build-app is followed to the
 * letter, against a real server and with a real git.
 */
import { afterAll, describe, expect, setDefaultTimeout, test as testing } from 'bun:test'
import { mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { wireSchema } from '../actions/invoke'
import { type Skill, skillNames, skillsIn } from '../actions/skills'
import { document, documentIn } from '../apps/documents'
import { ManifestSchema } from '../apps/manifest'
import { agentsGuide, templateFor } from '../apps/template'
import { uiEntries } from '../apps/ui-guide'
import { idPrefix, type NodeId } from '../core/ids'
import { type Language, languages } from '../core/languages'
import { z } from '../core/schema'
import { inLanguage } from '../core/speaking'
import { text } from '../core/text'
import { registry } from '../registry'
import { overview, serveWorld } from '../testing/apps'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { createWorld, type World } from '../testing/world'

setDefaultTimeout(60_000)
afterAll(cleanupTempDirs)

const repo = join(import.meta.dir, '..', '..', '..')
type Fence = { readonly lang: string; readonly about: string; readonly code: string }
const fencesOf = (s: { readonly content: string }): Fence[] =>
  [...s.content.matchAll(/^```(\w+) ?(.*)\n([\s\S]*?)^```$/gm)].map(([, lang = '', about = '', code = '']) => ({
    lang,
    about,
    code,
  }))
const proseOf = (s: { readonly content: string }) => s.content.replace(/^```[\s\S]*?^```$/gm, '')
const exampleId = (prefix: string) => `${prefix}01JEXAMPLE0000000000000000`
const withIds = (code: string, project: string, node: string) =>
  code.replaceAll('prj_…', project).replaceAll('nd_…', node)

/** A repo as an agent has it, with the packages `bun install` would bring. Returns what tsc says. */
function typecheck(files: Record<string, string>): string {
  const dir = tempDir('aina-skill-code')
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  for (const f of templateFor(['books'], true)) write(f.path, f.content)
  for (const [path, content] of Object.entries(files)) write(path, content)
  symlinkSync(join(repo, 'ui/node_modules'), join(dir, 'node_modules'))
  const ran = Bun.spawnSync([join(repo, 'node_modules/.bin/tsc'), '-p', dir], { cwd: dir })
  return ran.stdout.toString() + ran.stderr.toString()
}

/** Stands in for a package from npm that a skill shows and this repo does not install: what is used of it. */
const fromNpm = `declare module 'onnxruntime-web/wasm' {
  export const env: { wasm: { numThreads?: number; wasmBinary?: ArrayBufferLike | Uint8Array } }
  export class Tensor {
    constructor(type: 'float32', data: Float32Array, dims: number[])
    readonly data: unknown
  }
  export class InferenceSession {
    static create(model: Uint8Array): Promise<InferenceSession>
    readonly inputNames: readonly string[]
    readonly outputNames: readonly string[]
    run(feeds: Record<string, Tensor>): Promise<Record<string, Tensor>>
  }
}
`

/** How many characters it takes to say the same, next to Chinese. */
const wordier: Readonly<Record<Language, number>> = { 'zh-TW': 1, 'zh-CN': 1, ja: 1.6, en: 2.6 }

type Table = {
  readonly name: string
  readonly columns: readonly { readonly name: string; readonly options?: string[] }[]
}
/** The table that the guide has its reader make. */
const tableOf = (steps: readonly Fence[]): Table =>
  JSON.parse(steps.find((f) => f.about === 'change_tables')?.code ?? '{}').ops[0]

/** A skill that is not translated yet is read in the original, where the names Aina itself gives differ. */
const isTranslated = (l: Language, name: Skill['name']) => documentIn(l, `skills/${name}/SKILL.md`) !== null

describe.each(languages)('in %s', (l) => {
  /** What reads words without a request reads them in `l`, and a user's agent is told in `l` too. */
  const test = (name: string, run: () => void | Promise<void>) => testing(name, () => inLanguage(l, run))
  const person = async (w: World, name: string) => {
    const user = w.user(name)
    await w.ok(user.session, 'account.update_profile', { displayName: name, language: l })
    return user
  }

  const skills = skillsIn(l)
  const all = [...skills.values()]
  const skill = (name: Skill['name']): Skill => {
    const s = skills.get(name)
    if (!s) throw new Error(`no skill ${name}`)
    return s
  }

  /** The skills, and the AGENTS.md they send the reader to. */
  const read = [...all, { name: 'AGENTS.md', content: agentsGuide() }]
  /** What those write in `code`, as [skill, words] pairs. */
  const spoken = read.flatMap((s) => [...proseOf(s).matchAll(/`([^`]+)`/g)].map((m) => [s.name, m[1] ?? ''] as const))

  describe('each skill', () => {
    test('every folder in skills/ is listed, and the other way around', () => {
      expect(readdirSync(join(repo, 'skills')).sort()).toEqual([...skillNames].sort())
    })

    for (const s of all) {
      test(`${s.name}: says when to read it, stays short, and links to files that are there`, () => {
        const file = document(l, `skills/${s.name}/SKILL.md`)
        expect(file).toStartWith(`---\nname: ${s.name}\ndescription: `)
        expect(s.description.length).toBeWithin(10, 100 * wordier[l])
        expect(s.content.length).toBeWithin(500, 6000 * wordier[l])
        const linked = [...s.content.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1] ?? '')
        expect([...new Set(linked)].sort()).toEqual([...s.files.keys()].sort())
      })
    }
  })

  describe('what they mention exists', () => {
    const properties = (schema: unknown): string[] =>
      typeof schema !== 'object' || schema === null
        ? []
        : Object.entries(schema).flatMap(([key, value]) => [
            ...(key === 'properties' && typeof value === 'object' && value !== null ? Object.keys(value) : []),
            ...properties(value),
          ])
    const tools = registry.actions.filter((a) => a.mcp)
    const fields = new Set(tools.flatMap((a) => properties(z.toJSONSchema(wireSchema(a), { io: 'input' }))))
    const sdkTypes = readFileSync(join(repo, 'sdk/src/types.ts'), 'utf8')
    const codes = [...(sdkTypes.match(/export type ErrorCode =[\s\S]*?\n\/\*\*/)?.[0] ?? '').matchAll(/'(\w+)'/g)].map(
      (m) => m[1] ?? '',
    )

    test('tools, their fields and error codes', () => {
      const known = (word: string) => registry.byTool(word) || fields.has(word) || codes.includes(word)
      const words = spoken.filter(([, word]) => /^[a-z]+(_[a-z]+)+$/.test(word) && word !== 'node_modules')
      expect(words.length).toBeGreaterThan(20)
      expect(words.filter(([, word]) => !known(word))).toEqual([])
    })

    test('functions of the SDK', () => {
      const browser = [
        'var',
        'light-dark',
        'env',
        'alert',
        'confirm',
        'eval',
        'map',
        'all',
        'Number',
        'preventDefault',
        'setAttribute',
        'Date',
        'toISOString',
        'toLocaleString',
        'toLocaleDateString',
      ]
      const methods = [...sdkTypes.matchAll(/^ {2}(\w+)\??\(/gm)].map((m) => m[1] ?? '')
      const known = new Set([...methods, ...browser, ...uiEntries().map((e) => e.name), 'refresh'])
      const words = spoken.flatMap(([name, word]) =>
        [...word.matchAll(/([\w-]+)\(/g)].map((m) => [name, m[1] ?? ''] as const),
      )
      expect(words.length).toBeGreaterThan(20)
      expect(words.filter(([, word]) => !known.has(word))).toEqual([])
    })

    test('components, their fields and the design variables', () => {
      const tokens = readFileSync(join(repo, 'ui/src/tokens.css'), 'utf8')
      const variables = spoken.flatMap(([, word]) => word.match(/--aina-[\w-]+/g) ?? [])
      expect(variables.length).toBeGreaterThan(5)
      expect(variables.filter((v) => !tokens.includes(`${v}:`))).toEqual([])
      const names = new Set(uiEntries().map((e) => e.name))
      const mentioned = spoken.filter(([name, word]) => name === 'app-ui' && /^[A-Z][a-zA-Z]+$/.test(word))
      expect(mentioned.length).toBeGreaterThan(10)
      expect(mentioned.filter(([, word]) => !names.has(word))).toEqual([])
      expect(skill('app-ui').files.get('components.md')).toMatch(/^- Stat\S/m)
    })

    test('fields of aina.json, all of them', () => {
      const shown = agentsGuide().match(/^```json\n([\s\S]*?)^```$/m)?.[1] ?? ''
      const example = skill('build-app').files.get('example/aina.json') ?? ''
      for (const file of [shown.replaceAll(/nd_[^"]*/g, 'nd_…'), example]) {
        const given = JSON.parse(withIds(file, '', exampleId(idPrefix.node)))
        expect(Object.keys(given)).toEqual(Object.keys(ManifestSchema.shape))
        ManifestSchema.parse(given)
      }
    })

    test('skills', () => {
      const { instructions, actions } = text.skills
      for (const said of [
        agentsGuide(),
        instructions,
        text.apps.howTo('apps/x', true),
        text.apps.howTo('apps/x', false),
      ]) {
        expect(said).toContain('read_skill')
      }
      expect(actions.read).toContain('build-app')
      for (const name of instructions.match(/\b(build|debug|app|work)-[a-z]+(-[a-z]+)*/g) ?? [])
        expect(skillNames).toContain(name as Skill['name'])
      for (const tool of instructions.match(/[a-z]+(_[a-z]+)+/g) ?? []) expect(registry.byTool(tool)).toBeDefined()
      // Whoever starts at get_app is given the call itself.
      expect(text.apps.howTo('apps/x', true)).toMatch(
        /read_skill\b.*\{ "skill": "build-app" \}|\{ "skill": "build-app" \}.*read_skill\b/,
      )
      const headers = ['content-type', 'idempotency-key']
      const others = [
        ...headers,
        'react-dom',
        'lucide-react',
        'onnxruntime-web',
        'aina-dev',
        'non-fast-forward',
        'writing-mode',
        'font-weight',
      ]
      const names = spoken
        .map(([, word]) => word)
        .filter((word) => /^[a-z]+(-[a-z]+)+$/.test(word) && !others.includes(word))
      expect(names.length).toBeGreaterThan(3)
      expect(names.filter((n) => !skills.has(n as Skill['name']))).toEqual([])
    })

    test('every tool call they show is one the tool takes', () => {
      const calls = all.flatMap(fencesOf).filter((f) => f.lang === 'json')
      expect(calls.length).toBeGreaterThan(4)
      for (const { about, code } of calls) {
        const def = registry.byTool(about)
        if (!def) throw new Error(`no tool ${about}`)
        const input = JSON.parse(withIds(code, exampleId(idPrefix.project), exampleId(idPrefix.node)))
        expect(wireSchema(def).safeParse(input).error?.issues ?? []).toEqual([])
      }
    })
  })

  const example = (path: string) => skill('build-app').files.get(`example/${path}`) ?? ''

  describe('code', () => {
    test('every piece compiles on its own against the SDK, and the example does as it stands', () => {
      const pieces = read.flatMap((s) =>
        fencesOf(s)
          .filter((f) => ['ts', 'tsx'].includes(f.lang))
          .map((f, i) => [`packages/shown/${s.name}-${i}.${f.lang}`, `${f.code}\nexport {}\n`] as const),
      )
      expect(pieces.length).toBeGreaterThanOrEqual(2)
      const screens = ['compose.tsx', 'days.tsx'].map((f) => {
        const code = skill('app-ui').files.get(f)
        if (!code) throw new Error(`app-ui has no ${f}`)
        return [`packages/shown/${f}`, code] as const
      })
      const said = typecheck({
        ...Object.fromEntries([...pieces, ...screens]),
        'types/from-npm.d.ts': fromNpm,
        'apps/books/src/App.tsx': example('App.tsx'),
      })
      expect(said).toBe('')
      expect(typecheck({ 'apps/books/src/main.tsx': "import { nothing } from '@aina/sdk'\nnothing()\n" })).toContain(
        'nothing',
      )
    })
  })

  test('the statement app-data adds up with gives each person their own total', async () => {
    const w = createWorld()
    const { session } = await person(w, '小安')
    const sql = skill('app-data').content.match(/= `\n([\s\S]*?)`/)?.[1] ?? ''
    // The tables and columns are named by the statement, in the order it names them.
    const [name = '', amount = '', people = '', expenses = '', payer = ''] = [...sql.matchAll(/"([^"]+)"/g)].map(
      (m) => m[1] ?? '',
    )
    const projectId = (await w.ok<{ id: string }>(session, 'projects.create', { name: 'Trip' })).id
    let nodeId = ''
    const does = async (action: string, input: object) => {
      const { basis } = await w.ok<{ basis: number }>(session, 'projects.get', { projectId })
      return w.ok<{ id: string }>(session, action, { projectId, basis, ...(nodeId ? { nodeId } : {}), ...input })
    }
    nodeId = (await does('tree.create_node', { parentId: null, kind: 'database', title: 'Trip' })).id
    const named = { name, type: 'text' }
    await does('database.change_tables', {
      ops: [
        { op: 'add', name: people, columns: [named] },
        {
          op: 'add',
          name: expenses,
          columns: [named, { name: amount, type: 'number' }, { name: payer, type: 'relation', table: people }],
        },
      ],
    })
    const paid = (what: string, cost: number, who: string) => ({
      cells: { [name]: what, [amount]: cost, [payer]: [who] },
    })
    await does('database.write_tables', {
      writes: [
        { table: people, rows: [{ cells: { [name]: '小安' } }, { cells: { [name]: '小波' } }] },
        { table: expenses, rows: [paid('午餐', 300, '小安'), paid('車票', 500, '小波'), paid('晚餐', 700, '小安')] },
      ],
    })
    const { rows } = await w.ok<{ rows: unknown[][] }>(session, 'database.sql', { projectId, sql })
    expect(rows).toEqual([
      ['小安', 1000],
      ['小波', 500],
    ])
    w.close()
  })

  describe.skipIf(!isTranslated(l, 'build-app'))('build-app, followed to the letter', () => {
    test('ends in an app that built, is live, and works for a person', async () => {
      const s = serveWorld()
      const w = s.world
      const ann = await person(w, '小安')
      const project = await w.createProject(ann)
      const agent = w.agent(ann, '小波')
      const token = w.agentToken(agent)
      const mcp = await w.mcp(w.agentSession(agent))
      // Where there is no terminal, as here: on a computer of its own. web/scripts/verify-skills.ts does it in ~/app.
      const all = fencesOf(skill('build-app'))
      const clones = all.filter((f) => f.about === 'clone')
      expect(clones).toHaveLength(1)
      const elsewhere = all.filter((f) => !['read_file', 'browser_open', 'clone'].includes(f.about))
      const steps = elsewhere.flatMap((f) => (f.about === 'get_app' ? [f, ...clones] : [f]))
      const node: Record<string, NodeId> = {}
      const nodeOf = (tool: string) => (tool === 'change_tables' ? node.database : node.app) ?? ''
      let clone = ''
      /** What the step runs after the types are checked, which needs the packages. */
      const pushOf = ({ code }: Fence) => String(JSON.parse(code).command).split('typecheck && ')[1] ?? ''
      type Said = { ok: boolean; value: { id: NodeId; repo: string; folder: string }; change?: { rev: number } }
      let basis = 0
      const callTool = async ({ about, code }: Fence): Promise<Said> => {
        const input = { ...JSON.parse(withIds(code, project, nodeOf(about))) }
        if ('basis' in input) input.basis = basis
        const said = await mcp.call(about, input)
        expect(said.text).toStartWith('{"ok":true')
        const out: Said = JSON.parse(said.text)
        basis = out.change?.rev ?? basis
        if (about === 'create_node') {
          node[input.kind] = out.value.id
        }
        return out
      }
      const sh = (script: string, cwd: string, env: Record<string, string> = {}) => {
        const home = { HOME: cwd, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_AUTHOR_NAME: 'a' }
        const who = {
          GIT_AUTHOR_EMAIL: 'a@example.test',
          GIT_COMMITTER_NAME: 'a',
          GIT_COMMITTER_EMAIL: 'a@example.test',
        }
        const proc = Bun.spawn(['sh', '-ec', script], {
          cwd,
          env: { PATH: process.env.PATH ?? '', AINA_TOKEN: token, ...home, ...who, ...env },
          stdout: 'pipe',
          stderr: 'pipe',
        })
        return Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]).then(
          ([out, err, code]) => {
            if (code !== 0) throw new Error(out + err)
            return out + err
          },
        )
      }

      let app: Said['value'] | null = null
      for (const step of steps) {
        if (step.about === 'get_app') app = (await callTool(step)).value
        else if (step.about === 'clone') {
          const at = tempDir('aina-skill-clone')
          await sh(step.code, at, { REPO: app?.repo ?? '' })
          clone = join(at, 'aina-app')
          // The token is nowhere in what was written.
          expect(readFileSync(join(clone, '.git/config'), 'utf8')).not.toContain(token)
        } else if (step.about === 'run_command') {
          const to = (path: string) => join(clone, app?.folder ?? '', path)
          writeFileSync(to('aina.json'), withIds(example('aina.json'), project, node.database ?? ''))
          writeFileSync(to('src/App.tsx'), withIds(example('App.tsx'), project, node.database ?? ''))
          const pushed = await sh(pushOf(step), clone)
          expect(pushed).toContain(text.apps.git.live(app?.folder ?? '', 2, '').trimEnd())
        } else await callTool(step)
      }

      const now = await overview(w, ann.session, project, node.app as NodeId)
      expect(now).toMatchObject({ live: { number: 2 }, latest: { number: 2, ok: true, requested: null } })
      // What the example writes fits the columns the guide makes.
      const table = tableOf(all)
      const [title, author, state, chapter] = table.columns
      const cells = {
        [title?.name ?? '']: 'Kafka',
        [author?.name ?? '']: null,
        [state?.name ?? '']: state?.options?.[0],
        [chapter?.name ?? '']: 3,
      }
      const { basis: at } = await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId: project })
      await w.ok(ann.session, 'database.write_rows', {
        projectId: project,
        nodeId: node.database,
        table: table.name,
        basis: at,
        rows: [{ cells }],
      })
      await mcp.close()
      await s.close()
    })
  })

  describe('read_skill', () => {
    type Said = { ok: boolean; value: { skills?: { skill: string }[]; content?: string; files?: string[] } }
    test('lists the skills, reads one and its files, for an agent that may enter no project', async () => {
      const w = createWorld()
      const mcp = await w.mcp(w.agentSession(w.agent(await person(w, '小安'), '小波')))
      const ask = async (input: Record<string, unknown>): Promise<Said> =>
        JSON.parse((await mcp.call('read_skill', input)).text)
      expect((await ask({})).value.skills?.map((s) => s.skill)).toEqual([...skillNames])
      const { value } = await ask({ skill: 'build-app' })
      expect(value.content).toBe(skill('build-app').content)
      expect(value.files).toContain('example/App.tsx')
      expect((await ask({ skill: 'build-app', file: 'example/App.tsx' })).value.content).toBe(example('App.tsx'))
      expect((await ask({ skill: 'app-data', file: 'aina-sdk.d.ts' })).value.content).toContain(
        "declare module '@aina/sdk'",
      )
      await mcp.close()
      w.close()
    })

    test('a file asked of the wrong skill comes back with the right one', async () => {
      const w = createWorld()
      const mcp = await w.mcp((await person(w, '小安')).session)
      const said = await mcp.call('read_skill', { skill: 'build-app', file: 'components.md' })
      expect(said.text).toContain('app-ui')
      await mcp.close()
      w.close()
    })

    test('reads nothing that is not on the list', async () => {
      const w = createWorld()
      const mcp = await w.mcp((await person(w, '小安')).session)
      const paths = ['../../CLAUDE.md', '../app-ui/SKILL.md', '/etc/hosts', 'SKILL.md', 'constructor', 'example']
      for (const input of [
        ...paths.map((file) => ({ skill: 'build-app', file })),
        { skill: '../docs' },
        { skill: '__proto__' },
        { file: 'example/App.tsx' },
      ]) {
        const said = await mcp.call('read_skill', input)
        expect(said.isError).toBe(true)
        expect(JSON.parse(said.text).error.code).toBe('invalid')
      }
      await mcp.close()
      w.close()
    })
  })
})
