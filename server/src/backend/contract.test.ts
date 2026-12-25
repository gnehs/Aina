import { expect, test } from 'bun:test'
import { readStandIns } from './contract'
import { readSaid } from './pipe'

const standIn = (i: number) => i.toString(16).padStart(32, '0')
const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`欄位${i}`, standIn(i)]))
const taken = [
  {},
  many(10),
  { ['字'.repeat(64)]: standIn(1) },
  JSON.parse(`{ "__proto__": "${standIn(1)}", "constructor": "${standIn(2)}" }`) as object,
]
const refused = [
  null,
  'username',
  [standIn(1)],
  many(11),
  { ['字'.repeat(65)]: standIn(1) },
  { password: 'captcha' },
  { password: standIn(1).slice(1) },
  { password: `${standIn(1)}0` },
  { password: 'A'.repeat(32) },
  { password: ` ${standIn(1).slice(1)}` },
  { password: 1 },
  { username: standIn(1), 身分證字號: standIn(1) },
]

test('stand-ins are at most ten, under short names, each thirty-two hex digits of its own', () => {
  for (const made of taken)
    expect([made, Object.entries(readStandIns(made) ?? {})]).toEqual([made, Object.entries(made)])
  for (const made of refused) expect([made, readStandIns(made)]).toEqual([made, null])
})

test('the backend program takes a call of a process only with stand-ins that read so', () => {
  const call = (standIns: unknown) => {
    const about = { kind: 'connect', connection: 'bank', method: 'POST', path: '/', headers: [], hasBody: true }
    return readSaid(JSON.parse(JSON.stringify({ t: 'env', run: 'r', call: 1, asked: { ...about, standIns } })))
  }
  for (const made of [null, ...taken]) {
    const read = call(made)
    const got = read?.t === 'env' && read.asked.kind === 'connect' ? read.asked.standIns : undefined
    expect([made, got && Object.entries(got)]).toEqual([made, made && Object.entries(made)])
  }
  for (const made of refused.slice(1)) expect([made, call(made)]).toEqual([made, null])
})
