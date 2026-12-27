import { afterAll, beforeEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fakeCutter } from '../testing/maps'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { CutterFailed, estimate, extract } from './map-cutter'
import { protomapsSource } from './map-source'

const fake = fakeCutter()
const cut = { source: 'https://maps.invalid/world.pmtiles', bbox: [135.72, 34.95, 135.79, 35.02], maxzoom: 15 } as const
const run = (signal = new AbortController().signal) => ({ signal, folder: tempDir('aina-cut') })
beforeEach(() => fake.tell())
afterAll(cleanupTempDirs)

test('asks how large the area is before downloading, then cuts it with progress', async () => {
  const at = run()
  expect(await estimate(fake.program, cut, at)).toBe(2_900_000)
  const output = join(at.folder, 'map.part')
  const heard: number[] = []
  await extract(fake.program, cut, output, at, (done) => heard.push(done))
  expect(readFileSync(output, 'utf8')).toBe('PMTiles\x03the map')
  expect(heard.at(-1)).toBe(1)
  expect(fake.runs().at(-1)?.args).toEqual([
    'extract',
    cut.source,
    output,
    '--bbox=135.72,34.95,135.79,35.02',
    '--maxzoom=15',
  ])
})

test('the program gets none of the environment of Aina', async () => {
  process.env.AINA_SECRET_OF_A_TEST = 'x'
  await estimate(fake.program, cut, run())
  delete process.env.AINA_SECRET_OF_A_TEST
  // macOS adds its own to every process.
  expect(
    fake
      .runs()
      .at(-1)
      ?.env.filter((k) => !k.startsWith('__CF')),
  ).toEqual(['HOME', 'TMPDIR'])
})

test('tells a site it cannot reach from data it cannot read', async () => {
  fake.tell({ fail: 'Get "https://maps.invalid": dial tcp: lookup maps.invalid: no such host' })
  const unreachable = await estimate(fake.program, cut, run()).catch((e) => e)
  expect(unreachable).toBeInstanceOf(CutterFailed)
  expect(unreachable.why).toBe('network')
  fake.tell({ fail: 'magic number not detected. confirm this is a PMTiles archive' })
  expect((await estimate(fake.program, cut, run()).catch((e) => e)).why).toBe('failed')
})

test('stopping kills the program', async () => {
  fake.tell({ hold: true })
  const stop = new AbortController()
  const at = run(stop.signal)
  const done = extract(fake.program, cut, join(at.folder, 'map.part'), at, () => stop.abort())
  expect((await done.catch((e) => e)).name).toBe('AbortError')
})

test('takes the newest daily build, asking once an hour', async () => {
  let asked = 0
  let time = 0
  const source = protomapsSource(
    async () => {
      asked++
      return Response.json([
        { key: '20260102.pmtiles', uploaded: '2026-01-02T00:00:00Z' },
        { key: 'notes.txt', uploaded: '2026-02-01T00:00:00Z' },
        { key: '20260101.pmtiles', uploaded: '2026-01-01T00:00:00Z' },
      ])
    },
    () => time,
  )
  expect(await source()).toBe('https://build.protomaps.com/20260102.pmtiles')
  await source()
  expect(asked).toBe(1)
  time += 3_600_001
  await source()
  expect(asked).toBe(2)
})
