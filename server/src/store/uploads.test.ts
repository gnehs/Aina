import { afterEach, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId } from '../core/ids'
import { bytesOf, hangingAfter } from '../testing/files'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { createUploads } from './uploads'

afterEach(cleanupTempDirs)

function setup() {
  const dir = join(tempDir(), 'uploads')
  const uploads = createUploads({ freeBytes: () => Number.MAX_SAFE_INTEGER, reserveBytes: 0 })
  const id = newId.upload()
  const userId = newId.user()
  const later = new Date(Date.now() + 3_600_000).toISOString()
  uploads.create(dir, {
    id,
    folder: '',
    name: 'a.bin',
    size: 4,
    maxBytes: 4,
    sha256: null,
    holder: { kind: 'human', userId },
    by: { kind: 'human', userId, name: '小安' },
    meta: { reason: null, taskId: null, model: null },
    expiresAt: later,
    app: null,
    link: null,
    state: { kind: 'open', received: 0 },
  })
  return {
    uploads,
    dir,
    id,
    send: (offset: number, body: ReadableStream<Uint8Array>) =>
      uploads.append(
        dir,
        id,
        offset,
        body,
        () => 4,
        () => later,
      ),
    part: () => readFileSync(join(dir, `${id}.part`), 'utf8'),
  }
}
const whole = (content: string) => new Blob([bytesOf(content)]).stream()
const interruptedAt = (received: number) => ({ at: 'written', received, stop: 'interrupted' }) as const

test('a newer request ends one that is still opening the file and one that still waits', async () => {
  const { send, part } = setup()
  const opening = hangingAfter('ab')
  const waiting = hangingAfter('ab')
  const answers = await Promise.all([send(0, opening.body), send(0, waiting.body), send(0, whole('abcd'))])
  expect(answers).toEqual([interruptedAt(0), interruptedAt(0), { at: 'written', received: 4, stop: null }])
  expect([opening.cancelled(), waiting.cancelled()]).toEqual([true, true])
  expect(part()).toBe('abcd')
})

test('a newer request ends one that is writing and one that still waits, and goes on after what was written', async () => {
  const { send, part, uploads, dir, id } = setup()
  const writing = hangingAfter('ab')
  const waiting = hangingAfter('cd')
  const first = send(0, writing.body)
  await writing.taken
  const second = send(2, waiting.body)
  const third = send(2, whole('cd'))
  expect(await Promise.all([first, second, third])).toEqual([
    interruptedAt(2),
    interruptedAt(2),
    { at: 'written', received: 4, stop: null },
  ])
  expect([writing.cancelled(), waiting.cancelled()]).toEqual([true, true])
  expect(part()).toBe('abcd')
  expect(uploads.read(dir, id)?.state).toEqual({ kind: 'open', received: 4 })
})

test('removing an upload ends every request to it, whether it opens the file, writes or waits', async () => {
  for (const begun of [false, true]) {
    const { send, uploads, dir, id } = setup()
    const first = hangingAfter('ab')
    const second = hangingAfter('cd')
    const sending = [send(0, first.body)]
    if (begun) await first.taken
    sending.push(send(2, second.body))
    await uploads.remove(dir, id)
    expect((await Promise.all(sending)).map((a) => a.stop)).toEqual(['interrupted', 'interrupted'])
    expect([first.cancelled(), second.cancelled()]).toEqual([true, true])
    expect(existsSync(dir) && readdirSync(dir)).toEqual([])
    expect(uploads.active(id)).toBe(false)
  }
})
