/** Who waits, what is made once, what stays on the disk. The making itself is stood in for. */
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, rmSync, statfsSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId, type ProjectId } from '../core/ids'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { type Attempt, createPictureCache, type PictureDeps, type Wanted } from './picture-cache'

afterAll(cleanupTempDirs)

const bytes = 100

/** A cache whose pictures are made when the test says. */
function cache(deps: Partial<PictureDeps> = {}) {
  const dir = deps.dir ?? tempDir('aina-pictures')
  const project = newId.project()
  const jobs: { owner: string; from: string; side: number; end: (attempt?: Attempt['kind']) => void }[] = []
  const gone = new Set<ProjectId>()
  let [under, most] = [0, 0]
  let now = Date.parse('2030-01-01T00:00:00Z')
  const pictures = createPictureCache({
    dir,
    make: (owner, { from, to, side }) =>
      new Promise((resolve) => {
        let over = false
        under++
        most = Math.max(most, under)
        jobs.push({
          owner,
          from,
          side,
          end(kind = 'made') {
            if (over) return
            over = true
            under--
            if (kind === 'made') writeFileSync(to, Buffer.alloc(bytes))
            resolve(kind === 'lost' ? { kind, why: 'crashed' } : { kind })
          },
        })
      }),
    maxBytes: () => 10_000,
    freeBytes: () => Number.MAX_SAFE_INTEGER,
    reserveBytes: 0,
    exists: (id) => !gone.has(id),
    now: () => new Date(now),
    log: (message, error) => {
      throw new Error(`${message}: ${error}`)
    },
    ...deps,
  })
  const original = (name: string) => ({
    ...{ path: `/blobs/${name}`, sha256: name, size: 1_000_000, mime: 'image/jpeg', name: `${name}.jpg` },
  })
  const ask = (name: string, more: Partial<Wanted> = {}) =>
    pictures.get({
      project,
      asker: 'ann',
      original: original(name),
      size: 'small',
      left: new AbortController().signal,
      ...more,
    })
  const get = async (name: string, more: Partial<Wanted> = {}) => {
    const got = await ask(name, more)
    return got.kind === 'picture' ? got.picture : null
  }
  /** Ends what is under way, and what comes after it, until what is waited for is there. */
  async function finish<T>(waited: Promise<T>): Promise<T> {
    let over = false
    const settled = () => {
      over = true
    }
    waited.then(settled, settled)
    // The next one begins once the disk is done with the one before, however long that takes.
    for (let done = 0; !over || done < jobs.length; ) {
      if (done < jobs.length) jobs[done++]?.end()
      await Bun.sleep(1)
    }
    return waited
  }
  return {
    ...{ pictures, dir, project, jobs, gone, ask, get, finish },
    /** How many were made at the same time, at most. */
    most: () => most,
    later: (ms: number) => {
      now += ms
    },
    on: () => (existsSync(join(dir, project)) ? readdirSync(join(dir, project)).sort() : []),
  }
}

test('two at a time, each picture once, and nobody is turned away', async () => {
  const c = cache()
  const asked = Array.from({ length: 60 }, (_, i) => c.get(`p${i % 40}`))
  expect(c.jobs).toHaveLength(2)
  const got = await c.finish(Promise.all(asked))
  expect([c.most(), c.jobs.length]).toEqual([2, 40])
  expect(got.filter((p) => p === null)).toEqual([])
  expect(await c.get('p0')).toMatchObject({ name: 'p0.webp', mime: 'image/webp', sha256: 'p0.small.1' })
  expect(c.jobs).toHaveLength(40)
})

test('those who ask take turns, so one long album does not hold up the next person', async () => {
  const c = cache()
  const all = ['a1', 'a2', 'a3', 'a4', 'a5'].map((name) => c.get(name))
  all.push(c.get('b1', { asker: 'bo' }))
  await c.finish(Promise.all(all))
  expect(c.jobs.map((j) => j.from.slice('/blobs/'.length))).toEqual(['a1', 'a2', 'a3', 'b1', 'a4', 'a5'])
  // A child only ever meets the pictures of one project.
  expect(new Set(c.jobs.map((j) => j.owner))).toEqual(new Set([c.project]))
})

test('what nobody waits for any more is not made, unless somebody else still does', async () => {
  const c = cache()
  void c.get('a')
  void c.get('b')
  const [ann, bo] = [new AbortController(), new AbortController()]
  const alone = c.get('c', { left: ann.signal })
  const first = c.get('d', { left: bo.signal })
  const second = c.get('d')
  ann.abort()
  bo.abort()
  expect(await alone).toBeNull()
  expect(await first).toBeNull()
  expect(await c.finish(second)).not.toBeNull()
  expect(c.jobs.map((j) => j.from.slice('/blobs/'.length))).toEqual(['a', 'b', 'd'])
})

test('who has waited long is told it is coming, and the picture is still made', async () => {
  const c = cache({ timing: { waitMs: 5 } })
  expect(await c.ask('a')).toEqual({ kind: 'coming' })
  expect(await c.finish(c.get('a'))).not.toBeNull()
  expect(c.jobs).toHaveLength(1)
})

test('what cannot be made is not said to be coming', async () => {
  const c = cache({ log: () => {} })
  for (const kind of ['original', 'later', 'lost'] as const) {
    const got = c.ask(kind)
    await Bun.sleep(1)
    c.jobs.at(-1)?.end(kind)
    expect([kind, await got]).toEqual([kind, { kind: 'original' }])
    c.later(1)
  }
})

test('one whose child was lost is left alone for ten minutes, then made', async () => {
  const logged: unknown[] = []
  const c = cache({ log: (message, why) => logged.push([message, why]) })
  const first = c.get('a')
  c.jobs[0]?.end('lost')
  expect(await first).toBeNull()
  c.later(10 * 60_000 - 1)
  expect(await c.ask('a')).toEqual({ kind: 'original' })
  expect(c.jobs).toHaveLength(1)
  c.later(1)
  const again = c.get('a')
  await Bun.sleep(1)
  c.jobs[1]?.end()
  expect(await again).not.toBeNull()
  expect(logged).toEqual([['pictures: one could not be made, to be tried again later', 'crashed']])
})

test('a large one goes before the small ones the same person waits for, and nobody else loses their turn', async () => {
  const c = cache()
  const all = ['a1', 'a2', 'a3', 'a4'].map((name) => c.get(name))
  all.push(c.get('b1', { asker: 'bo' }))
  all.push(c.get('L1', { size: 'large' }), c.get('L2', { size: 'large' }))
  await c.finish(Promise.all(all))
  expect(c.jobs.map((j) => j.from.slice('/blobs/'.length))).toEqual(['a1', 'a2', 'L1', 'b1', 'L2', 'a3', 'a4'])
})

test('a file with none is not tried again; one that was only not made now is', async () => {
  const c = cache()
  for (const [name, kind, tries] of [
    ['broken', 'original', 1],
    ['busy', 'later', 2],
  ] as const) {
    const before = c.jobs.length
    for (let i = 0; i < 2; i++) {
      const got = c.get(name)
      await Bun.sleep(1)
      c.jobs.at(-1)?.end(kind)
      expect(await got).toBeNull()
    }
    expect([name, c.jobs.length - before]).toEqual([name, tries])
  }
  expect(readdirSync(c.dir)).toEqual([])
})

test('over the limit, what has gone unused longest goes, and nothing used this minute', async () => {
  const c = cache({ maxBytes: () => 2 * bytes })
  const made = async (name: string) => {
    const got = await c.finish(c.get(name))
    c.jobs.length = 0
    return got
  }
  await made('a')
  await made('b')
  await made('c')
  // All three are new, so all three stay, over the limit or not.
  expect(c.on()).toHaveLength(3)
  c.later(120_000)
  await c.get('a')
  await made('d')
  expect(c.on()).toEqual(['a.small.1.webp', 'd.small.1.webp'])
})

test('a start throws away what was half made and counts what is there, oldest first', async () => {
  const dir = tempDir('aina-pictures')
  const before = join(dir, 'prj_before')
  mkdirSync(before)
  writeFileSync(join(dir, 'left.part'), 'half')
  for (const [i, name] of ['old', 'new'].entries()) {
    writeFileSync(join(before, name), Buffer.alloc(bytes))
    utimesSync(join(before, name), 1000 + i, 1000 + i)
  }
  const c = cache({ dir, maxBytes: () => bytes })
  await c.pictures.counted
  expect([readdirSync(dir), readdirSync(before)]).toEqual([['prj_before'], ['new']])
})

test('the pictures of a deleted project go, and one being made then does not bring the folder back', async () => {
  const c = cache()
  await c.finish(c.get('a'))
  const under = c.get('b')
  const waiting = [c.get('c'), c.get('e')]
  c.gone.add(c.project)
  c.pictures.forget(c.project)
  expect(await c.finish(Promise.all([under, ...waiting]))).toEqual([null, null, null])
  expect(readdirSync(c.dir)).toEqual([])
})

describe('room on the disk', () => {
  test('with less left than is kept free, nothing is made', async () => {
    const c = cache({ freeBytes: () => 10, reserveBytes: 100 })
    expect(await c.get('a')).toBeNull()
    expect(c.jobs).toEqual([])
  })

  test('a folder deleted while running is made again', async () => {
    const room = (dir: string) => statfsSync(dir).bavail
    const c = cache({ freeBytes: room })
    const made = (name: string) => c.finish(c.get(name))
    expect(await made('a')).not.toBeNull()
    rmSync(c.dir, { recursive: true })
    expect(await made('a')).not.toBeNull()
  })
})

test('once stopped, whoever waits is let go', async () => {
  const c = cache()
  const got = c.get('a')
  void c.pictures.stop()
  expect(await got).toBeNull()
  expect(await c.get('b')).toBeNull()
  c.jobs[0]?.end()
})
