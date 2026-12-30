/**
 * People editing one doc at the same time, over a network that delays, reorders and loses answers, with
 * input methods composing and pages left open and closed. Every run is random with a fixed seed; the
 * seed is in the failure message.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import type { Rev } from '../../../../../server/src/core/ids'
import { cleanupTempDirs } from '../../../../../server/src/testing/tmp'
import { createWorld } from '../../../../../server/src/testing/world'
import { ApiError, type ApiFailure } from '../../../api/client'
import { type Block, normalize, stable } from './blocks'
import { DocSession, type Link, type Surface } from './session'
import type { Remote, Save } from './sync'
import { opened } from './testing'

afterAll(cleanupTempDirs)

const block = (id: string, words: string, children: Block[] = [], type = 'bulletListItem'): Block => ({
  id,
  type,
  props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
  content: words ? [{ type: 'text', text: words, styles: {} }] : [],
  children,
})
const kidsOf = (b: Block) => b.children as Block[]
const wordsOf = (b: Block) => (b.content as { text: string }[]).map((c) => c.text).join('')
const withWords = (b: Block, words: string) => block(b.id, words, kidsOf(b))
const said = (b: Block | null | undefined): string[] =>
  b ? [...wordsOf(b).split(' ').filter(Boolean), ...kidsOf(b).flatMap(said)] : []
const idsIn = (b: Block): string[] => [b.id, ...kidsOf(b).flatMap(idsIn)]
const isBlank = (b: Block | undefined) => b?.type === 'paragraph' && wordsOf(b) === ''

type Backend = {
  read(since?: number): Promise<Remote | null>
  write(basis: number, save: Save): Promise<number | null>
  doc(): Promise<Block[]>
}
const refuse = (failure: ApiFailure): never => {
  throw new ApiError(failure)
}

/** The server's rules for one doc, in memory: versions per block, tombstones, conflicts, unique ids. */
function memoryServer(initial: Block[]): Backend {
  type Row = { block: Block; rev: number }
  let clock = 1
  let rows: Row[] = initial.map((b) => ({ block: b, rev: 1 }))
  const tombs = new Map<string, number>()
  return {
    async read(since) {
      if (since === clock) return null
      return {
        basis: clock,
        ids: rows.map((r) => r.block.id),
        revs: rows.map((r) => r.rev),
        blocks: new Map(rows.filter((r) => r.rev > (since ?? -1)).map((r) => [r.block.id, r.block])),
      }
    },
    async write(basis, { puts, deletes }) {
      const rev = clock + 1
      const next = [...rows]
      let wrote = false
      const used = new Set<number>()
      const touch = (id: string) => used.add(rows.find((r) => r.block.id === id)?.rev ?? tombs.get(id) ?? 0)
      const find = (id: string) => next.findIndex((r) => r.block.id === id)
      for (const id of deletes) {
        if (find(id) === -1) continue
        touch(id)
        next.splice(find(id), 1)
        wrote = true
      }
      for (const p of puts) {
        touch(p.blockId)
        const at = find(p.blockId)
        const had = next[at]
        const block = p.content === undefined ? had?.block : (JSON.parse(p.content) as Block)
        if (!block) continue
        const after = p.after
        const stays = after === undefined || (at >= 0 && (after === null ? at === 0 : next[at - 1]?.block.id === after))
        if (had && stays && stable(had.block) === stable(block)) continue
        wrote = true
        if (had && stays) next[at] = { block, rev }
        else {
          if (had) next.splice(at, 1)
          if (typeof after === 'string' && find(after) === -1) touch(after)
          const to = after === null ? 0 : after === undefined || find(after) === -1 ? next.length : find(after) + 1
          next.splice(to, 0, { block, rev })
        }
      }
      if (!wrote) return null
      if ([...used].some((r) => r > basis))
        return refuse({ code: 'conflict', message: 'conflict', basis: basis as Rev, rows: [] })
      const all = next.flatMap((r) => idsIn(r.block))
      if (new Set(all).size !== all.length) return refuse({ code: 'not_allowed', message: 'duplicate id' })
      for (const r of rows) if (!next.some((n) => n.block.id === r.block.id)) tombs.set(r.block.id, rev)
      for (const n of next) tombs.delete(n.block.id)
      rows = next
      clock = rev
      return rev
    },
    doc: async () => rows.map((r) => r.block),
  }
}

/** The real server, same doc for everyone. */
async function realServer(initial: Block[]): Promise<Backend & { close(): void }> {
  const w = createWorld()
  const ann = w.user('小安')
  const projectId = await w.createProject(ann)
  const { basis } = await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })
  const { id: nodeId } = await w.ok<{ id: string }>(ann.session, 'tree.create_node', {
    projectId,
    basis,
    parentId: null,
    kind: 'doc',
    title: '文件',
  })
  type Wire = {
    unchanged: boolean
    basis: number
    ids: string[]
    revs: number[]
    blocks: { id: string; content: string }[]
  }
  const self: Backend & { close(): void } = {
    async read(since) {
      const r = await w.ok<Wire>(ann.session, 'doc.blocks', {
        projectId,
        nodeId,
        ...(since === undefined ? {} : { since }),
      })
      if (r.unchanged) return null
      return { ...r, blocks: new Map(r.blocks.map((b) => [b.id, JSON.parse(b.content)])) }
    },
    async write(b, save) {
      const r = await w.invoke(ann.session, 'doc.put_blocks', { projectId, nodeId, basis: b, ...save })
      if (!r.ok) return refuse(r.error as ApiFailure)
      return r.change?.rev ?? null
    },
    async doc() {
      const r = await self.read()
      return r ? r.ids.flatMap((id) => r.blocks.get(id) ?? []) : []
    },
    close: () => w.close(),
  }
  await self.write((await self.read())?.basis ?? 0, {
    puts: initial.map((b, i) => ({ blockId: b.id, after: initial[i - 1]?.id ?? null, content: JSON.stringify(b) })),
    deletes: [],
  })
  return self
}

/** Everything that happens later, in whatever order the run picks: network steps and timers. */
class Later {
  time = 0
  events: (() => void | Promise<void>)[] = []
  timers: { at: number; job: () => void }[] = []

  async pass(ms: number) {
    this.time += ms
    const due = this.timers.filter((t) => t.at <= this.time)
    this.timers = this.timers.filter((t) => t.at > this.time)
    for (const t of due) t.job()
    await tick()
  }
  async happen(i: number) {
    const [event] = this.events.splice(i, 1)
    await event?.()
    await tick()
  }
}
const tick = () => new Promise<void>((r) => setImmediate(r))

type Weather = 'fine' | 'bad'

function linkOver(server: Backend, later: Later, random: (n: number) => number, weather: () => Weather): Link {
  const call = <T>(job: () => Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      const offline = () => reject(new ApiError({ code: 'network', message: 'lost' }))
      const luck = weather() === 'bad' ? random(10) : 9
      if (luck === 0) later.events.push(offline)
      else if (luck === 1) {
        // The answer is given up on, and the request arrives all the same, perhaps much later.
        later.events.push(offline, async () => void (await job().catch(() => undefined)))
      } else
        later.events.push(async () => {
          const answer = await job().then(
            (v) => () => resolve(v),
            (e) => () => reject(e),
          )
          later.events.push(luck === 2 ? offline : answer)
        })
    })
  return {
    read: (since) => call(() => server.read(since)),
    write: (basis, save) => call(() => server.write(basis, save)),
    writers: async () => new Map(),
    missingPictures: async () => new Set<string>(),
    lostPictures: () => undefined,
    inTree: () => true,
    later(ms, job) {
      const timer = { at: later.time + ms, job }
      later.timers.push(timer)
      return () => {
        later.timers = later.timers.filter((t) => t !== timer)
      }
    },
    now: () => later.time,
  }
}

/** An editor as the session sees it, which fails the run when it is written to at the wrong moment. */
class Person implements Surface {
  doc: Block[] = []
  composingIn: string | null = null
  typingIn: string | null = null
  open = false
  /** What the session did wrong; it would take an error thrown at it for a network failure. */
  fault: string | null = null
  constructor(
    readonly name: string,
    readonly session: DocSession,
    private readonly fresh: () => string,
  ) {}
  enter() {
    this.doc = [...this.session.document()]
    this.keepBlank()
    this.session.attach(this)
    this.open = true
  }
  leave() {
    this.composingIn = null
    this.typingIn = null
    this.open = false
    this.session.detach()
  }
  private keepBlank() {
    if (!isBlank(this.doc.at(-1))) this.doc.push(block(this.fresh(), '', [], 'paragraph'))
  }
  read() {
    return [...this.doc]
  }
  busy() {
    return this.typingIn
  }
  cursor() {
    return null
  }
  goBelow() {}
  composing() {
    return this.composingIn !== null
  }
  write(next: readonly Block[]) {
    if (this.composingIn) this.fault ??= `${this.name}: written to while composing`
    const ids = next.flatMap(idsIn)
    if (new Set(ids).size !== ids.length) this.fault ??= `${this.name}: the doc holds one id twice`
    this.doc = [...next]
    this.keepBlank()
  }
  edit(change: (doc: Block[]) => Block[]) {
    this.doc = change([...this.doc])
    this.keepBlank()
    this.session.changed()
  }
}

async function run(seed: number, server: Backend, people: number, steps: number) {
  let state = seed
  const random = (n: number) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff
    return (state >> 8) % n
  }
  const later = new Later()
  let weather: Weather = 'fine'
  let made = 0
  const newId = () => `s${seed}-${made++}`
  /** Every word anyone typed, and those someone who could read them chose to take away. */
  const typed = new Set((await server.doc()).flatMap(said))
  const dropped = new Set<string>()
  const word = () => {
    const t = `w${made++}`
    typed.add(t)
    return t
  }
  const crew = Array.from({ length: people }, (_, i) => {
    const link = linkOver(server, later, random, () => weather)
    return new Person(`person ${i}`, new DocSession(link), newId)
  })
  for (const who of crew) {
    const loaded = who.session.load()
    await tick()
    while (later.events.length) await later.happen(0)
    await loaded
    who.enter()
  }
  weather = 'bad'

  const change = (doc: Block[], id: string, f: (b: Block) => Block): Block[] =>
    doc.map((b) => (b.id === id ? f(b) : { ...b, children: change(kidsOf(b), id, f) }))
  const drop = (b: Block | null | undefined) => {
    for (const t of said(b)) dropped.add(t)
  }
  const choose = (who: Person) => {
    const { clashes } = who.session.snapshot()
    const c = clashes[random(clashes.length)]
    if (!c) return
    const keep = random(2) ? 'mine' : 'theirs'
    const [kept, lost] = keep === 'mine' ? [c.theirs, null] : [null, who.doc.find((b) => b.id === c.id)]
    drop(kept)
    drop(lost)
    who.session.resolve(c.id, keep)
  }
  const act = (who: Person) => {
    if (!who.open) return random(3) ? undefined : who.enter()
    const what = random(16)
    const top = who.doc[random(who.doc.length)]
    if (!top) return
    if (who.composingIn) {
      // While composing only the composition itself can go on, or the page can be left.
      if (what === 0) return who.leave()
      const id = who.composingIn
      if (what > 6) return
      who.composingIn = null
      if (what > 1) who.edit((doc) => change(doc, id, (b) => withWords(b, `${wordsOf(b)} ${word()}`)))
      who.session.released()
      return
    }
    const inner = [top, ...kidsOf(top)][random(1 + kidsOf(top).length)] ?? top
    const at = who.doc.indexOf(top)
    const prev = who.doc[at - 1]
    switch (what) {
      case 0:
      case 1:
      case 2:
        who.typingIn = top.id
        return who.edit((doc) => change(doc, inner.id, (b) => withWords(b, `${wordsOf(b)} ${word()}`.trim())))
      case 3:
        who.typingIn = top.id
        who.composingIn = inner.id
        return
      case 4: {
        const id = newId()
        who.typingIn = id
        return who.edit((doc) => doc.toSpliced(at, 0, block(id, word())))
      }
      case 5:
        drop(top)
        who.typingIn = null
        return who.edit((doc) => doc.filter((b) => b.id !== top.id))
      case 6:
        for (const t of wordsOf(inner).split(' ')) dropped.add(t)
        who.typingIn = top.id
        return who.edit((doc) => change(doc, inner.id, (b) => withWords(b, word())))
      case 7:
        if (isBlank(top)) return
        return who.edit((doc) => {
          const rest = doc.filter((b) => b !== top)
          return rest.toSpliced(random(rest.length), 0, top)
        })
      case 8:
        if (!prev || isBlank(top) || prev.type === 'paragraph' || kidsOf(top).length) return
        return who.edit((doc) =>
          doc.filter((b) => b !== top).map((b) => (b === prev ? { ...b, children: [...kidsOf(b), top] } : b)),
        )
      case 9: {
        const kid = kidsOf(top).at(-1)
        if (!kid) return
        return who.edit((doc) =>
          doc.flatMap((b) => (b === top ? [{ ...b, children: kidsOf(b).slice(0, -1) }, kid] : [b])),
        )
      }
      case 10:
        who.typingIn = null
        return who.session.released()
      case 11:
        return void who.session.sync()
      case 12:
        return void who.session.save()
      case 13:
        return choose(who)
      case 14:
        return random(4) ? undefined : who.leave()
      default:
        return who.session.online()
    }
  }

  for (let i = 0; i < steps; i++) {
    const roll = random(10)
    if (roll < 5) act(crew[random(people)] as Person)
    else if (roll < 9 && later.events.length) await later.happen(random(later.events.length))
    else await later.pass(random(2500))
    await tick()
    for (const { fault, session } of crew) {
      if (fault) throw new Error(fault)
      const { save } = session.snapshot()
      if (save.kind === 'failed') throw new Error(`the server refused a save: ${save.message}`)
    }
    // Alone in the doc, nothing can be someone else's change, whatever answers were lost.
    if (people === 1 && crew[0]?.session.snapshot().clashes.length) throw new Error('clashes with itself')
  }

  weather = 'fine'
  const same = async () => {
    const want = (await server.doc()).map(stable)
    return crew.every((who) => {
      const have = who.doc.slice(0, isBlank(who.doc.at(-1)) && !want.includes(stable(who.doc.at(-1))) ? -1 : undefined)
      return !who.session.unsaved() && have.length === want.length && have.every((b, i) => stable(b) === want[i])
    })
  }
  let rounds = 0
  while (later.events.length || !(await same())) {
    if (++rounds > 300) throw new Error('never came to agree')
    for (const who of crew) {
      if (!who.open) who.enter()
      who.composingIn = null
      who.typingIn = null
      while (who.session.snapshot().clashes.length) choose(who)
      void who.session.save()
      void who.session.sync()
    }
    await tick()
    while (later.events.length) await later.happen(0)
    await later.pass(1000)
  }
  const left = new Set((await server.doc()).flatMap(said))
  const lost = [...typed].filter((t) => !left.has(t) && !dropped.has(t))
  if (lost.length) throw new Error(`lost without a word: ${lost.join(' ')}`)
}

const start = () => [block('a', '甲', [block('a1', '甲一')]), block('b', '乙'), block('c', '丙')]

describe('whatever happens in whatever order', () => {
  test('everyone ends with what the server has, and no one’s words are gone unless someone took them away', async () => {
    for (let seed = 1; seed <= 3000; seed++) {
      try {
        await run(seed, memoryServer(start()), 1 + (seed % 3), 40 + (seed % 160))
      } catch (e) {
        throw new Error(`seed ${seed}: ${e instanceof Error ? e.message : e}`, { cause: e })
      }
    }
  }, 60_000)

  test('the same over the real server', async () => {
    for (let seed = 1; seed <= 25; seed++) {
      const server = await realServer(start())
      try {
        await run(seed, server, 2, 60)
      } catch (e) {
        throw new Error(`seed ${seed}: ${e instanceof Error ? e.message : e}`, { cause: e })
      } finally {
        server.close()
      }
    }
  }, 60_000)
})

test('what others wrote while someone composes is not taken for read, so it is asked for again', async () => {
  const server = memoryServer(start())
  const later = new Later()
  const link = linkOver(
    server,
    later,
    () => 9,
    () => 'fine',
  )
  const session = new DocSession(link)
  const who = new Person('小美', session, () => 'blank')
  const settle = async () => {
    await tick()
    while (later.events.length) await later.happen(0)
  }
  void session.open()
  expect(session.behind(1)).toBe(false)
  await settle()
  who.enter()
  expect(session.behind(1)).toBe(false)
  const theirs = JSON.stringify(block('a', '別人改的'))
  const clock = (await server.write(1, { puts: [{ blockId: 'a', content: theirs }], deletes: [] })) ?? 0
  who.composingIn = 'b'
  void session.sync()
  await settle()
  expect(session.behind(clock)).toBe(true)
  who.composingIn = null
  void session.sync()
  await settle()
  expect(session.behind(clock)).toBe(false)
  expect(who.doc.map(wordsOf)).toContain('別人改的')
})

describe('when there is no right to save any more', () => {
  async function typing() {
    const server = memoryServer(start())
    const later = new Later()
    let refusal: ApiFailure | null = null
    let viewer = false
    const whole = linkOver(
      server,
      later,
      () => 9,
      () => 'fine',
    )
    const link: Link = {
      ...whole,
      read: (since) => (refusal?.code === 'not_found' ? Promise.reject(new ApiError(refusal)) : whole.read(since)),
      get write() {
        if (viewer) return null
        return (basis: number, save: Save) =>
          refusal ? Promise.reject(new ApiError(refusal)) : server.write(basis, save)
      },
    }
    let made = 0
    const session = new DocSession(link)
    const who = new Person('小美', session, () => `blank${made++}`)
    const settle = async () => {
      await tick()
      while (later.events.length) await later.happen(0)
    }
    // The pointer over its row, then the click.
    void session.open()
    void session.open()
    await settle()
    expect([session.snapshot().loaded, session.unsaved()]).toEqual([1, false])
    who.enter()
    who.edit((doc) => doc.map((b) => (b.id === 'b' ? withWords(b, '乙 剛打的一大段') : b)))
    who.edit((doc) => doc.toSpliced(3, 0, block('n', '還有一段')))
    const refuse = (f: ApiFailure | null) => {
      refusal = f
    }
    const only = (look: boolean) => {
      viewer = look
    }
    return { server, session, who, settle, refuse, only, later }
  }
  const gone: ApiFailure = { code: 'not_found', message: '找不到' }
  const kept = '乙 剛打的一大段\n\n還有一段'

  test('removed from the project: what was typed stays to be copied, and counts as unsaved', async () => {
    const { session, who, settle, refuse } = await typing()
    refuse(gone)
    void session.save()
    await settle()
    expect(session.snapshot()).toMatchObject({ phase: 'missing', stranded: { why: 'gone', text: kept } })
    expect(session.unsaved()).toBe(true)
    who.leave()
    await settle()
    expect(session.snapshot().stranded?.text).toBe(kept)
  })

  test('found out by a read, or by saving on the way out: the same', async () => {
    for (const how of ['sync', 'leave'] as const) {
      const { session, who, settle, refuse } = await typing()
      refuse(gone)
      if (how === 'sync') void session.sync()
      else who.leave()
      await settle()
      expect(session.snapshot().stranded).toEqual({ why: 'gone', text: kept })
    }
  })

  test('nothing unsaved: nothing to keep', async () => {
    const { session, settle, refuse } = await typing()
    void session.save()
    await settle()
    refuse(gone)
    void session.sync()
    await settle()
    expect(session.snapshot()).toMatchObject({ phase: 'missing', stranded: null })
    expect(session.unsaved()).toBe(false)
  })

  test('let back in, the doc opens with the unsaved text folded in, and saves it', async () => {
    const { server, session, who, settle, refuse } = await typing()
    refuse(gone)
    void session.save()
    await settle()
    who.leave()
    await server.write(1, { puts: [{ blockId: 'a', content: JSON.stringify(block('a', '別人改的')) }], deletes: [] })
    refuse(null)
    void session.load()
    await settle()
    who.enter()
    expect(session.snapshot()).toMatchObject({ phase: 'ready', stranded: null })
    void session.save()
    await settle()
    expect((await server.doc()).map(wordsOf)).toEqual(['別人改的', '乙 剛打的一大段', '丙', '還有一段'])
  })

  test('lowered to viewing: the text is kept, and letting go of it shows what the server has', async () => {
    const { server, session, who, settle, refuse } = await typing()
    refuse({ code: 'forbidden', message: '需要「使用」以上的角色', need: 'use' })
    void session.save()
    await settle()
    expect(session.snapshot()).toMatchObject({ phase: 'ready', stranded: { why: 'readOnly', text: kept } })
    session.discard()
    who.leave()
    await settle()
    who.enter()
    expect(session.snapshot()).toMatchObject({ phase: 'ready', stranded: null })
    expect(session.unsaved()).toBe(false)
    expect(who.doc.slice(0, -1)).toEqual(await server.doc())
  })

  test('known here before anything is sent: the text is kept, and saved once there is a right to again', async () => {
    for (const how of ['save', 'sync', 'leave'] as const) {
      const { server, session, who, settle, only, later } = await typing()
      session.changed()
      only(true)
      expect(session.unsaved()).toBe(true)
      if (how === 'leave') who.leave()
      else void session[how]()
      await settle()
      expect(session.snapshot()).toMatchObject({ phase: 'ready', stranded: { why: 'readOnly', text: kept } })
      expect(session.unsaved()).toBe(true)
      expect((await server.doc()).map(wordsOf)).toEqual(['甲', '乙', '丙'])
      only(false)
      void session.sync()
      await settle()
      await later.pass(1000)
      await settle()
      expect((await server.doc()).map(wordsOf)).toEqual(['甲', '乙 剛打的一大段', '丙', '還有一段'])
      expect(session.snapshot().stranded).toBeNull()
      expect(session.unsaved()).toBe(false)
    }
  })

  test('a clash not decided yet: the person’s version is kept', async () => {
    const { server, session, settle, only, later } = await typing()
    await server.write(1, { puts: [{ blockId: 'b', content: JSON.stringify(block('b', '別人改的')) }], deletes: [] })
    void session.save()
    await settle()
    await later.pass(1000)
    await settle()
    expect(session.snapshot().clashes).toHaveLength(1)
    only(true)
    void session.sync()
    await settle()
    expect(session.snapshot().stranded).toEqual({ why: 'readOnly', text: '乙 剛打的一大段' })
  })

  test('taken out and let back in only to look: the text is still kept', async () => {
    const { session, settle, refuse, only } = await typing()
    refuse(gone)
    void session.save()
    await settle()
    refuse(null)
    only(true)
    void session.load()
    await settle()
    expect(session.snapshot()).toMatchObject({ phase: 'ready', stranded: { why: 'readOnly', text: kept } })
  })
})

describe('a doc nobody typed in', () => {
  /** Text in more runs than it needs, as anything but the editor may write; the editor joins them. */
  const split = (): Block => ({
    ...block('a', '', [], 'paragraph'),
    content: ['one ', 'two'].map((text) => ({ type: 'text', text, styles: {} })),
  })
  async function visit(change: (link: Link) => Link) {
    const server = await realServer([split()])
    const later = new Later()
    let writes = 0
    const link = linkOver(
      {
        ...server,
        write(basis, save) {
          writes++
          return server.write(basis, save)
        },
      },
      later,
      () => 9,
      () => 'fine',
    )
    const session = new DocSession(change(link))
    const who = new Person('小美', session, () => 'blank')
    const read = who.read.bind(who)
    who.read = () => read().map((b) => normalize(opened(b)))
    const settle = async () => {
      await tick()
      while (later.events.length) await later.happen(0)
    }
    const before = (await server.read())?.basis
    void session.load()
    for (let i = 0; i < 20 && !session.ready; i++) await settle()
    who.enter()
    session.changed()
    const unsaved = session.unsaved()
    who.leave()
    await settle()
    await later.pass(10_000)
    await settle()
    const after = (await server.read())?.basis
    server.close()
    return { writes, unsaved, moved: after !== before, state: session.snapshot() }
  }

  test('in a restore point: nothing is sent on leaving, whatever the editor made of it', async () => {
    const seen = await visit((link) => ({ ...link, write: null }))
    expect(seen).toMatchObject({ writes: 0, unsaved: false, moved: false })
    expect(seen.state).toMatchObject({ phase: 'ready', save: { kind: 'idle' }, stranded: null })
  })

  test('as it is now, with its text cut finer than the editor has it: nothing is sent either', async () => {
    const seen = await visit((link) => ({
      ...link,
      read: async (since) => {
        const r = await link.read(since)
        return r && { ...r, blocks: new Map([...r.blocks].map(([id, b]) => [id, normalize(b)])) }
      },
    }))
    expect(seen).toMatchObject({ writes: 0, unsaved: false, moved: false })
  })
})
