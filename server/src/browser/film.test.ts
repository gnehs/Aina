/** The program that makes the pictures needs a card, so a stand-in answers here: what counts is whose answer is whose. */
import { afterAll, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanupTempDirs, tempDir } from '../testing/tmp'
import { createFilms } from './film'

afterAll(cleanupTempDirs)

/** Answers a picture with its own bytes, the first as a key frame. `none`: it cannot make this one. `die`: it ends. */
const standIn = `
let read = Buffer.alloc(0), first = true
for await (const chunk of Bun.stdin.stream()) {
  read = Buffer.concat([read, chunk])
  while (read.length >= 4 && read.length >= 4 + read.readUInt32LE(0)) {
    const picture = Buffer.from(read.subarray(4, 4 + read.readUInt32LE(0)))
    read = read.subarray(4 + picture.length)
    if (picture.toString() === 'die') process.exit(1)
    const body = picture.toString() === 'none' ? Buffer.alloc(0) : picture
    const head = Buffer.alloc(5)
    head.writeUInt32LE(body.length)
    head[4] = first ? 1 : 0
    first = false
    process.stdout.write(Buffer.concat([head, body]))
  }
}`
function program(script: string) {
  const dir = tempDir('aina-film')
  writeFileSync(join(dir, 'film.ts'), script)
  writeFileSync(join(dir, 'film'), `#!/bin/sh\nexec "${process.execPath}" "${join(dir, 'film.ts')}"\n`, { mode: 0o755 })
  return join(dir, 'film')
}

test('each person has a film of their own, and it starts anew when its program ends', async () => {
  const films = createFilms(program(standIn), () => undefined)
  const picture = async (viewer: string, jpeg: string) => {
    const made = await films.picture(viewer, Buffer.from(jpeg))
    return made && [made.key, made.body.toString()]
  }
  try {
    expect(await Promise.all(['a1', 'a2', 'none', 'a3'].map((p) => picture('ann', p)))).toEqual([
      [true, 'a1'],
      [false, 'a2'],
      null,
      [false, 'a3'],
    ])
    expect(await picture('bob', 'b1')).toEqual([true, 'b1'])
    expect(await Promise.all([picture('ann', 'die'), picture('ann', 'a4')])).toEqual([null, null])
    expect(await picture('ann', 'a5')).toEqual([true, 'a5'])
    expect(await picture('bob', 'b2')).toEqual([false, 'b2'])
    films.end('bob')
    films.end('nobody')
    expect(await picture('bob', 'b3')).toEqual([true, 'b3'])
    expect(await picture('ann', 'a6')).toEqual([false, 'a6'])
  } finally {
    films.stop()
  }
})

test('a program that never made a picture is told of once and not started again', async () => {
  const told: string[] = []
  for (const exe of [program(`console.error('no card'); process.exit(1)`), '/nowhere/film']) {
    const films = createFilms(exe, (m) => told.push(m))
    expect(await films.picture('ann', Buffer.from('a1'))).toBeNull()
    expect(await films.picture('ann', Buffer.from('a2'))).toBeNull()
  }
  expect(told.length).toBe(2)
  expect(told[0]).toContain('no card')
})
