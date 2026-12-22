/** The steps from root into a project's place, with stand-ins that write down what each of them is told. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apartProblem, createSteps, findTools, systemPath, type Tools } from './linux-steps'
import type { Start } from './sandbox'

const names = [
  ...(['bash', 'choom', 'chown', 'du', 'env', 'ip', 'mkdir', 'nsenter'] as const),
  ...(['prlimit', 'setpriv', 'sh', 'unshare'] as const),
]
let dir: string
let home: string
let tools: Tools
const script = (path: string, text: string) => {
  writeFileSync(path, `#!/bin/sh\n${text}\n`)
  chmodSync(path, 0o755)
}

beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(process.env.AINA_TERMINAL_TEST ?? tmpdir(), 'aina-steps-')))
  home = join(dir, 'home')
  mkdirSync(join(dir, 'system'))
  mkdirSync(join(home, 'bin'), { recursive: true })
  // Each says who it is and what it sees, then does what comes after its own words.
  const note = (who: string) =>
    `echo "${who} $(/bin/pwd) $(/usr/bin/env | /usr/bin/sort | /usr/bin/tr '\\n' ' ')" >> ${dir}/seen`
  for (const name of names) script(join(home, 'bin', name), `echo ${name} >> ${dir}/theirs`)
  for (const name of ['choom', 'prlimit', 'setpriv', 'unshare', 'nsenter'])
    script(join(dir, 'system', name), `${note(name)}\nwhile [ "$1" != -- ]; do shift; done; shift\nexec "$@"`)
  script(join(dir, 'system', 'ip'), note('ip'))
  const real = Object.fromEntries(names.map((n) => [n, `/bin/${n}`]))
  const own = ['choom', 'prlimit', 'setpriv', 'unshare', 'nsenter', 'ip'].map((n) => [n, join(dir, 'system', n)])
  tools = { ...real, env: '/usr/bin/env', ...Object.fromEntries(own) } as Tools
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** Started as the program starts it, but with everything of the project's within reach. */
function run({ argv, cwd, env }: Start) {
  for (const f of ['seen', 'theirs']) rmSync(join(dir, f), { force: true })
  const out = Bun.spawnSync([...argv], { cwd, env }).stdout.toString()
  const seen = readFileSync(join(dir, 'seen'), 'utf8').trim().split('\n')
  return { out, seen, theirs: existsSync(join(dir, 'theirs')) ? readFileSync(join(dir, 'theirs'), 'utf8') : '' }
}

describe('on the way in', () => {
  const within = () => ({
    cwd: home,
    env: { PATH: join(home, 'bin'), LD_PRELOAD: 'theirs.so', NODE_OPTIONS: 'x', HOME: home },
  })
  const told = '/bin/pwd; echo "$PATH $LD_PRELOAD $NODE_OPTIONS"; choom'

  test('no step runs a program of the project’s, sees its variables or stands in its folder; the command does', () => {
    const { out, seen, theirs } = run(createSteps(tools).enter(20_000, 1, 9, ['/bin/bash', '-c', told], within()))
    expect(seen.map((l) => l.split(' ')[0])).toEqual(['choom', 'prlimit', 'setpriv', 'nsenter', 'setpriv'])
    for (const line of seen) {
      expect(line.split(' ')[1]).toBe('/')
      expect(line).toContain(` PATH=${systemPath} `)
      expect(line).not.toContain(dir)
      expect(line).not.toMatch(/LD_PRELOAD|NODE_OPTIONS|HOME=/)
    }
    expect(out).toBe(`${home}\n${join(home, 'bin')} theirs.so x\n`)
    expect(theirs).toBe('choom\n')
  })

  test('the same for the process that keeps the network, which gets nothing of the project’s at all', () => {
    const { out, seen } = run(createSteps(tools).apart(20_000, 9, ['/bin/bash', '-c', '/bin/pwd; echo "$PATH"']))
    expect(seen.map((l) => l.split(' ')[0])).toEqual(['choom', 'prlimit', 'setpriv', 'unshare', 'ip', 'setpriv'])
    expect(out).toBe(`/\n${systemPath}\n`)
  })
})

test('the tools are the system’s, whatever PATH the program itself was started with', () => {
  const before = process.env.PATH
  process.env.PATH = `${join(home, 'bin')}:${before}`
  try {
    const found = findTools()
    // A Mac has not all of them. There the first one missing is named.
    if ('missing' in found) expect(findTools(join(home, 'bin'))).not.toHaveProperty('missing')
    else for (const path of Object.values(found)) expect(path).not.toStartWith(dir)
    expect(findTools(join(dir, 'nothing'))).toEqual({ missing: 'bash' })
  } finally {
    process.env.PATH = before
  }
})

test.each([
  ['a network of its own with loopback', 'net:[2]', 'lo', '0000000000000000', '1', null],
  ['the program’s own network', 'net:[1]', 'lo', '0000000000000000', '1', 'no_network'],
  ['one that leads out', 'net:[2]', 'lo eth0@if7', '0000000000000000', '1', 'no_network'],
  ['one without loopback', 'net:[2]', '', '0000000000000000', '1', 'no_network'],
  ['no network named', '', 'lo', '0000000000000000', '1', 'no_network'],
  ['a right that is left', 'net:[2]', 'lo', '0000000000001000', '1', 'not_apart'],
  ['a way to new rights', 'net:[2]', 'lo', '0000000000000000', '0', 'not_apart'],
] as const)('seen from inside: %s', (_, net, up, caps, noNew, problem) => {
  const seen = `net=${net}\nup=${up}\nCapEff:\t${caps}\nNoNewPrivs:\t${noNew}`
  expect(apartProblem(seen, 'net:[1]')).toBe(problem)
})
