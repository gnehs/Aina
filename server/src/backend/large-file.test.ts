/**
 * A large file of the library in an app's server, at the limits a new installation has: read with
 * `env.readFile`, copied into a `WebAssembly.Memory` and summed there (docs/decisions/66).
 */

import { afterAll, expect, test } from 'bun:test'
import type { NodeId } from '../core/ids'
import { ainaJson } from '../testing/aina-json'
import { checkout, createNode, openTo, overview, publish, says, serveWorld, visitor } from '../testing/apps'
import { able, startedBackend } from '../testing/backend'
import { filesClient } from '../testing/files'
import { cleanupTempDirs } from '../testing/tmp'

const SIZE = 52 * 1024 * 1024
const PAGE = 64 * 1024

/**
 * By hand: `sum(length)` adds the first `length` bytes of the memory it is given, modulo 2^32.
 *
 *   (module
 *     (import "env" "memory" (memory 1))
 *     (func (export "sum") (param $length i32) (result i32) (local $i i32) (local $total i32)
 *       (block (loop
 *         (br_if 1 (i32.ge_u (local.get $i) (local.get $length)))
 *         (local.set $total (i32.add (local.get $total) (i32.load8_u (local.get $i))))
 *         (local.set $i (i32.add (local.get $i) (i32.const 1)))
 *         (br 0)))
 *       (local.get $total)))
 */
const section = (id: number, ...body: number[]) => [id, body.length, ...body]
const word = (s: string) => [s.length, ...Buffer.from(s)]
const body = [
  ...[1, 2, 0x7f],
  ...[0x02, 0x40, 0x03, 0x40],
  ...[0x20, 1, 0x20, 0, 0x4f, 0x0d, 1],
  ...[0x20, 2, 0x20, 1, 0x2d, 0, 0, 0x6a, 0x21, 2],
  ...[0x20, 1, 0x41, 1, 0x6a, 0x21, 1],
  ...[0x0c, 0, 0x0b, 0x0b, 0x20, 2, 0x0b],
]
const summing = new Uint8Array([
  ...[0, ...Buffer.from('asm'), 1, 0, 0, 0],
  ...section(1, 1, 0x60, 1, 0x7f, 1, 0x7f),
  ...section(2, 1, ...word('env'), ...word('memory'), 2, 0, 1),
  ...section(3, 1, 0),
  ...section(7, 1, ...word('sum'), 0, 0),
  ...section(10, 1, body.length, ...body),
])

const program = `
import summing from './sum.wasm'
export default {
  async fetch(request, env) {
    const id = new URL(request.url).searchParams.get('id')
    const bytes = new Uint8Array(await (await env.readFile({ id })).arrayBuffer())
    const memory = new WebAssembly.Memory({ initial: Math.ceil(bytes.length / ${PAGE}) })
    new Uint8Array(memory.buffer).set(bytes)
    const { sum } = new WebAssembly.Instance(summing, { env: { memory } }).exports
    return Response.json({ length: bytes.length, sum: sum(bytes.length) >>> 0 })
  },
}
`

const stops: (() => Promise<unknown>)[] = []
afterAll(async () => {
  for (const stop of stops.reverse()) await stop()
  cleanupTempDirs()
})

test.skipIf(!able)(
  'a file of 52 MB is read and summed within the memory a process has by default',
  async () => {
    const started = await startedBackend()
    stops.push(() => started.stop())
    const s = serveWorld({ backendRunner: started.runner })
    stops.push(() => s.close())
    const w = s.world
    const ann = w.user('小安')
    const project = await w.createProject(ann)
    await w.ok(ann.session, 'apps.set_auto_publish', { projectId: project, on: false })

    const content = new Uint8Array(SIZE)
    let expected = 0
    for (let n = 0; n < SIZE; n++) {
      const byte = (n * 31 + (n >>> 16)) & 0xff
      content[n] = byte
      expected = (expected + byte) >>> 0
    }
    const file = await filesClient(w, ann, project, s.site).upload('weights.bin', content)

    const id = (await createNode(w, ann.session, project, 'app', '加總')) as NodeId
    const { folder } = await overview(w, ann.session, project, id)
    const repo = await checkout(s, project, w.agentToken(w.agent(ann, '寫加總')))
    repo.write({
      [`${folder}/aina.json`]: ainaJson({ files: true }),
      [`${folder}/src/main.tsx`]: "document.title = '加'",
      [`${folder}/server/index.ts`]: program,
      [`${folder}/server/sum.wasm`]: summing,
    })
    expect((await repo.push()).code).toBe(0)
    const [build] = (await overview(w, ann.session, project, id)).versions
    await publish(w, ann, project, id, build?.buildId ?? null)
    await openTo(w, ann, project, id, 'members')
    const { live } = await overview(w, ann.session, project, id)
    const page = await visitor(s, w.login(ann.id)).open(live?.url ?? '')

    for (let round = 0; round < 3; round++) {
      const from = performance.now()
      const res = await s.fetch(new URL(`${page.base}api/sum?id=${file.id}`, s.site).href, {
        headers: { ...says.asking, authorization: `Bearer ${page.meta?.token}` },
      })
      expect([res.status, await res.json()]).toEqual([200, { length: SIZE, sum: expected }])
      const run = started.records.at(-1)
      console.log(
        `52 MB, run ${round + 1}: ${Math.round(performance.now() - from)} ms, CPU ${run?.cpuMs} ms, ` +
          `memory ${run?.memoryMb} MB`,
      )
    }
  },
  60_000,
)
