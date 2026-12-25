/** deploy/release-notes.sh, which the publish workflow runs before it builds a tag, in a repository of its own. */
import { afterAll, expect, test } from 'bun:test'
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanupTempDirs, tempDir } from './testing/tmp'

afterAll(cleanupTempDirs)

const dir = tempDir('aina-release')
const run = (command: string[]) => {
  const env = {
    PATH: process.env.PATH ?? '',
    HOME: dir,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'test',
    GIT_AUTHOR_EMAIL: 'test@localhost',
    GIT_COMMITTER_NAME: 'test',
    GIT_COMMITTER_EMAIL: 'test@localhost',
  }
  const r = Bun.spawnSync(command, { cwd: dir, env })
  return { status: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() }
}
function commit(version: string | null) {
  const said = version === null ? {} : { version }
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify({ name: 'aina', ...said }, null, 2)}\n`)
  run(['git', 'add', '-A'])
  run(['git', 'commit', '-q', '--allow-empty', '-m', `chore: ${version}`])
}
const notes = (tag: string, at?: string) => run(['sh', 'deploy/release-notes.sh', tag, ...(at ? [at] : [])])

mkdirSync(join(dir, 'deploy'))
copyFileSync(join(import.meta.dir, '../../deploy/release-notes.sh'), join(dir, 'deploy/release-notes.sh'))
mkdirSync(join(dir, 'docs/releases/zh-TW'), { recursive: true })
for (const version of ['0.3.0', '0.4.0', '0.5.0']) {
  writeFileSync(join(dir, `docs/releases/${version}.md`), '## Highlights\n')
  writeFileSync(join(dir, `docs/releases/zh-TW/${version}.md`), '## 更新重點\n')
}
run(['git', 'init', '-q'])
commit(null)
run(['git', 'tag', 'v0.3.0'])
commit('0.4.0')
run(['git', 'tag', 'v0.4.0'])

test('a version package.json says is printed, tagged or previewed', () => {
  for (const made of [notes('v0.4.0'), notes('v0.4.0', 'HEAD')]) {
    expect([made.status, made.err]).toEqual([0, ''])
    expect(made.out).toContain('## 更新重點')
  }
})

test('one it does not say is refused', () => {
  const made = notes('v0.5.0', 'HEAD')
  expect(made.status).toBe(1)
  expect(made.err).toContain('::error::package.json of HEAD says version 0.4.0, not 0.5.0')
  expect(made.out).toBe('')
})

test('a tag from before package.json said a version still prints, and a later one without it does not', () => {
  expect(notes('v0.3.0').status).toBe(0)
  const made = notes('v0.5.0', 'v0.3.0')
  expect(made.status).toBe(1)
  expect(made.err).toContain('says version nothing, not 0.5.0')
})
