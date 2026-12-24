/**
 * What compose.yaml lets aina and the browser program do. More would undo what holds when one of them is
 * broken into, fewer would stop it: containers.test.ts starts them with less and sees them fail. The
 * terminal's are in terminal/compose.test.ts.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { languages } from '../core/languages'
import { firstUser, lastUser, probeA, probeB } from '../terminal/users'
import { composeText, filledIn, guideLines, guideRuns, repoRoot, type Service, serviceOf, volumesOf } from './compose'
import { rightsOf } from './docker'

const [aina, browser] = [serviceOf('aina'), serviceOf('browser')]
/** Each of them would open a way around the rest. */
const wider = [
  'privileged',
  'devices',
  'pid',
  'ipc',
  'network_mode',
  'userns_mode',
  'cgroup',
  'extra_hosts',
  'group_add',
]
const withoutThose = (service: Service) => {
  for (const key of wider) expect([key, service[key]]).toEqual([key, undefined])
}

test('aina has exactly the rights it needs to start, and nothing to write in but its data and memory', () => {
  expect(aina.cap_drop).toEqual(['ALL'])
  expect([...(aina.cap_add ?? [])].sort()).toEqual(['CHOWN', 'DAC_OVERRIDE', 'SETGID', 'SETUID'])
  expect(aina.security_opt).toEqual(['no-new-privileges:true'])
  expect(aina.read_only).toBe(true)
  expect(aina.tmpfs).toEqual(['/tmp:mode=1777'])
  expect(aina.volumes).toEqual([
    'aina-data:/data',
    'browser-socket:/run/aina-browser',
    'terminal-socket:/run/aina-terminal',
  ])
  withoutThose(aina)
})

test('the browser has no rights, is never root, and has no list of system calls but the one for its sandbox', () => {
  expect(browser.cap_drop).toEqual(['ALL'])
  expect(browser.cap_add).toBeUndefined()
  expect(browser.security_opt).toEqual(['no-new-privileges:true', 'seccomp=./deploy/browser-seccomp.json'])
  expect(browser.read_only).toBe(true)
  expect(filledIn(browser.user ?? '')).toBe('1000:1000')
  expect(filledIn(browser.user ?? '', { PUID: '99', PGID: '100' })).toBe('99:100')
  withoutThose(browser)
})

test('the browser is off until asked for, sees nothing of /data but the profiles, and nobody can reach it', () => {
  expect(browser.profiles).toEqual(['browser'])
  expect(browser.volumes).toEqual([
    { type: 'volume', source: 'aina-data', target: '/profiles', volume: { subpath: 'users' } },
    'browser-socket:/run/aina-browser',
  ])
  expect(browser.tmpfs).toEqual(['/tmp:mode=1777'])
  expect(browser.ports).toBeUndefined()
  expect(browser.networks).toEqual(['browser'])
})

test('the list of system calls is a list of what is allowed, with only the four calls of Chromium’s sandbox added', () => {
  type Rule = { names: string[]; action: string; includes?: { caps?: string[] }; args?: unknown[] }
  const list = JSON.parse(readFileSync(join(repoRoot, 'deploy/browser-seccomp.json'), 'utf8')) as {
    defaultAction: string
    syscalls: Rule[]
  }
  expect(list.defaultAction).toBe('SCMP_ACT_ERRNO')
  const always = list.syscalls.filter((s) => s.action === 'SCMP_ACT_ALLOW' && !s.includes?.caps && !s.args?.length)
  const added = always.find((s) => s.names.includes('clone'))
  expect([...(added?.names ?? [])].sort()).toEqual(['chroot', 'clone', 'setns', 'unshare'])
  const free = new Set(always.flatMap((s) => s.names))
  for (const never of [
    'mount',
    'umount2',
    'bpf',
    'perf_event_open',
    'init_module',
    'kexec_load',
    'open_by_handle_at',
  ]) {
    expect([never, free.has(never)]).toEqual([never, false])
  }
})

const all = ['aina', 'browser', 'terminal']

test('where Aina is stands in one place, and whoever changes it there tells all three', () => {
  const text = composeText()
  // Also as a comment: someone would take the # away, and only one of the three would hear of it.
  const places = text.match(/^[ #]*AINA_ORIGIN: .*$/gm) ?? []
  expect(places).toHaveLength(1)
  for (const name of all) {
    const of = (file: string, env = {}) => filledIn(serviceOf(name, file).environment?.AINA_ORIGIN ?? '', env)
    expect(of(text)).toBe('http://localhost:3000')
    expect(of(text, { AINA_PORT: '8080' })).toBe('http://localhost:8080')
    expect(of(text, { AINA_ORIGIN: 'https://aina.example.com' })).toBe('https://aina.example.com')
    expect(of(text.replace(places[0] ?? '', '  AINA_ORIGIN: "https://edited.example.com"'))).toBe(
      'https://edited.example.com',
    )
  }
})

test('PUID and PGID are set once, for aina, the browser and both sockets', () => {
  // Each mention asks .env, so none can be another number than the rest.
  const mentions = composeText().match(/(?<=\$\{)P[UG]ID[^}]*(?=\})/g) ?? []
  expect(new Set(mentions)).toEqual(new Set(['PUID:-1000', 'PGID:-1000']))
  const env = { PUID: '99', PGID: '100', UMASK: '002' }
  const told = Object.entries(aina.environment ?? {}).map(([k, v]) => [k, filledIn(v, env)])
  expect(Object.fromEntries(told)).toMatchObject(env)
  expect(filledIn(browser.user ?? '', env)).toBe('99:100')
  // The terminal reads it from the folders it is given: it has to be root, and is nobody's number.
  expect(serviceOf('terminal').user).toBeUndefined()
  // An owner here would be asked about by compose each time it changes. aina gives them away when it starts.
  for (const name of ['browser-socket', 'terminal-socket']) {
    expect(volumesOf()[name]).toEqual({
      driver: 'local',
      driver_opts: { type: 'tmpfs', device: 'tmpfs', o: 'mode=0700' },
    })
  }
  for (const name of ['browser', 'terminal']) {
    expect(serviceOf(name).depends_on).toEqual({ aina: { condition: 'service_healthy' } })
  }
})

test('no project’s number can be aina’s: the start script refuses all of them', () => {
  const script = readFileSync(join(repoRoot, 'docker-entrypoint.sh'), 'utf8')
  const [, from, to] = script.match(/-ge (\d+) \] && \[ "\$2" -le (\d+) \]/) ?? []
  expect(Number(from)).toBeLessThanOrEqual(Math.min(probeA, probeB, firstUser))
  expect(Number(to)).toBeGreaterThanOrEqual(lastUser)
  // Those are the numbers the guide tells people not to use.
  for (const l of languages) expect(guideLines(l).join('\n')).toMatch(new RegExp(`${from}(?: to | 到 |〜)${to}`))
})

test.each(languages)('the guide in %s gives those who start aina without compose the same rights', (l) => {
  const runs = guideRuns(l)
  // What goes into Unraid's own field.
  const fields = guideLines(l).filter((line) => line.startsWith('--'))
  expect([runs.length, fields.length]).toEqual([2, 2])
  const words = rightsOf(aina).join(' ')
  for (const line of [...runs, ...fields]) expect(line).toContain(words)
  // With Chromium in it, it needs what the browser's container has for it as well.
  const seccomp = /--init --shm-size 1g --security-opt seccomp=(\S+)\/browser-seccomp\.json/
  expect(runs.find((line) => line.endsWith(' aina-single'))).toMatch(seccomp)
  expect(fields.find((line) => line.includes('seccomp='))?.match(seccomp)?.[1]).toStartWith('/')
})
