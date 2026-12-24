/** The rights compose.yaml gives the terminal: more would undo what keeps projects apart, fewer would stop it. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { languages } from '../core/languages'
import { settingRow } from '../core/settings'
import { guideFolder, repoRoot, serviceOf } from '../testing/compose'

const terminal = serviceOf('terminal')
const { type: total } = settingRow('backend.total')
const most = total.kind === 'number' ? total.max : 0

test('exactly the rights it needs', () => {
  expect(terminal.cap_drop).toEqual(['ALL'])
  expect([...(terminal.cap_add ?? [])].sort()).toEqual([
    ...['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'KILL', 'SETGID', 'SETUID', 'SYS_RESOURCE'],
  ])
  expect(terminal.security_opt).toEqual(['no-new-privileges:true', 'seccomp=./deploy/browser-seccomp.json'])
  expect(terminal.read_only).toBe(true)
  expect(terminal.init).toBe(true)
  for (const wider of ['privileged', 'devices', 'pid', 'ipc', 'network_mode', 'userns_mode', 'cgroup', 'extra_hosts']) {
    expect([wider, terminal[wider]]).toEqual([wider, undefined])
  }
})

test('off until asked for, and nothing of /data but the work folders, no socket of Docker’s, no way in', () => {
  expect(terminal.profiles).toEqual(['terminal'])
  expect(terminal.volumes).toEqual([
    { type: 'volume', source: 'aina-data', target: '/workspaces', volume: { subpath: 'workspaces' } },
    'terminal-socket:/run/aina-terminal',
  ])
  expect(terminal.ports).toBeUndefined()
  expect(terminal.networks).toEqual(['terminal'])
  expect(serviceOf('aina').networks).toBeUndefined()
  expect(serviceOf('browser').networks).toEqual(['browser'])
})

test('no folder every project can write in, and an end to what all of them take together', () => {
  expect(terminal.tmpfs).toEqual([
    ...['/tmp:mode=0755', '/run:mode=0755', '/usr/aina:size=256m,mode=0711'],
    // One for each process of a backend there may be and one to try the limits in, as large as what one may
    // take (backend/sandbox.ts).
    ...Array.from({ length: most + 1 }, (_, i) => `/usr/aina/tmp/${i + 1}/own:size=64m,nr_inodes=10k,mode=0700`),
  ])
  // What someone who keeps a compose.yaml of their own pastes into it.
  for (const l of languages) {
    const guide = readFileSync(join(repoRoot, guideFolder(l), 'install.md'), 'utf8')
    const pasted = [...guide.matchAll(/^ +- (\/usr\/aina\S*)$/gm)].map((m) => m[1])
    expect([l, pasted]).toEqual([l, (terminal.tmpfs as string[]).filter((line) => line.startsWith('/usr/aina'))])
  }
  expect(terminal.mem_limit).toMatch(/^\d+g$/)
  expect(terminal.pids_limit).toBeGreaterThan(200)
})
