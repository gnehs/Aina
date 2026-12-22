/**
 * What compose.yaml lets aina and the browser program do. More would undo what holds when one of them is
 * broken into, fewer would stop it: containers.test.ts starts them with less and sees them fail. The
 * terminal's are in terminal/compose.test.ts.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { filledIn, repoRoot, type Service, serviceOf } from './compose'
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

test('both programs are told where Aina is, in the same words as aina itself', () => {
  for (const name of ['browser', 'terminal']) {
    const { environment } = serviceOf(name)
    expect(environment?.AINA_ORIGIN).toBe(aina.environment?.AINA_ORIGIN)
    expect(filledIn(environment?.AINA_ORIGIN ?? '', { AINA_PORT: '8080' })).toBe('http://localhost:8080')
  }
})

test('the README gives those who start aina without compose the same rights', () => {
  const ways = readFileSync(join(repoRoot, 'README.md'), 'utf8')
    .replaceAll('\\\n', ' ')
    .split('\n')
    .filter((line) => line.includes('--cap-drop'))
  expect(ways.length).toBeGreaterThan(0)
  const words = rightsOf(aina).join(' ')
  for (const line of ways) expect(line.replace(/\s+/g, ' ')).toContain(words)
})
