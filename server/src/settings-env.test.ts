import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { languages } from './core/languages'
import { givenBy, serverSettings, startupSettings } from './core/settings'
import { withSettingsDoc } from './core/settings-doc'
import { guideFolder } from './testing/compose'

const root = join(import.meta.dir, '..', '..')
const listed = new Set<string>(
  [...Object.values(serverSettings), ...Object.values(startupSettings)].flatMap((s) => [...s.env]),
)

/** Where the whole environment is taken, to be handed on. Everything else gets an `env` or a setting. */
const entries = ['server/src/app.ts', 'server/src/cli.ts', 'server/src/main.ts', 'server/src/browser/main.ts'].concat(
  'server/src/terminal/main.ts',
)

const filesIn = (dir: string, kind: RegExp) =>
  readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
    .filter((f) => kind.test(f) && !/\.test\.tsx?$|(^|\/)testing\//.test(f))
    .map((f) => join(dir, f))
const code = [
  ...filesIn('server/src', /\.ts$/),
  ...filesIn('web/src', /\.tsx?$/),
  ...filesIn('sdk/src', /\.ts$/),
  'web/vite.config.ts',
]
const read = (file: string) => readFileSync(join(root, file), 'utf8')

/** Named on `env`, whatever it is called there, or written out as text to be looked up. */
const inCode = (source: string) =>
  [
    ...source.matchAll(/\b(?:env|Env|process\.env|Bun\.env)\??\.([A-Z][A-Z0-9_]*)\b/g),
    ...source.matchAll(/\benv\[\s*['"`](\w+)['"`]/g),
    ...source.matchAll(/['"`](AINA_[A-Z0-9_]+)['"`]/g),
    ...source.matchAll(/\{([^{}]*)\}\s*=\s*(?:process|Bun)\.env/g),
  ].flatMap((m) => (m[1] ?? '').match(/[A-Z][A-Z0-9_]+/g) ?? [])
/** Set for a container or read by its scripts, commented out or not. */
const inDeploy = (source: string) => [
  ...[...source.matchAll(/\$\{?([A-Z][A-Z0-9_]*)/g)].map((m) => m[1] ?? ''),
  ...[...source.matchAll(/^\s*(?:#\s*|ENV\s+)?([A-Z][A-Z0-9_]*)\s*[:=]\s*["'/\w]/gm)].map((m) => m[1] ?? ''),
]
/** Build arguments, which image compose takes, and Docker's own words: never in a running container. */
const building =
  /^(BUN_\w+|DEBIAN_SNAPSHOT|ALPINE_REFRESH|SOURCE_DATE_EPOCH|AINA_COMMIT|AINA_REGISTRY|AINA_TAG|BUILDPLATFORM|TARGET\w*|ALL)$/

test('every environment variable the code reads is in the table of core/settings.ts', () => {
  for (const file of code) {
    const unknown = inCode(read(file)).filter((name) => !listed.has(name))
    expect([file, unknown]).toEqual([file, []])
  }
})

test('and so is every one that a container is given', () => {
  const files = [
    'compose.yaml',
    'compose.gpu-intel.yaml',
    'compose.gpu-nvidia.yaml',
    'Dockerfile',
    'docker-entrypoint.sh',
  ]
  for (const file of files) {
    const unknown = inDeploy(read(file)).filter((name) => !listed.has(name) && !building.test(name))
    expect([file, unknown]).toEqual([file, []])
  }
})

test('the environment is taken in the programs’ entries only, never picked from by a name that is made up', () => {
  for (const file of code) {
    const source = read(file)
      .replaceAll(/\{[^{}]*\}\s*=\s*process\.env/g, '')
      // Only the words, for the bundler to put something else in their place.
      .replaceAll(/'process\.env'/g, '')
    const whole = [...source.matchAll(/(?:process|Bun)\.env\b(?!\??\.[A-Z])/g)]
    if (whole.length && !entries.includes(file)) expect(`${relative('.', file)} takes the whole environment`).toBe('')
    expect([file, source.match(/(?:process|Bun)\.env\[/g)]).toEqual([file, null])
  }
})

test.each(languages)('the guide in %s lists them as they are (bun run --cwd server settings:doc)', (l) => {
  const guide = read(`${guideFolder(l)}/install.md`)
  expect(guide).toBe(withSettingsDoc(guide, l))
})

test('a system that speaks a language Aina does not starts all the same; AINA_LANGUAGE has to be one of hers', () => {
  const given = (env: Record<string, string>) => {
    const { values, problems } = givenBy(env, 'aina')
    return problems[0]?.name ?? values.language ?? null
  }
  for (const LANG of ['fr', 'fr_FR.UTF-8', 'fr@euro', 'C', 'C.UTF-8', 'POSIX']) expect(given({ LANG })).toBeNull()
  expect(given({ LANG: 'ja_JP.UTF-8' })).toBe('ja')
  expect(given({ LANG: 'ja_JP.UTF-8', LC_ALL: 'en_US.UTF-8' })).toBe('en')
  expect(given({ LANG: 'ja_JP.UTF-8', AINA_LANGUAGE: 'zh-CN' })).toBe('zh-CN')
  for (const AINA_LANGUAGE of ['fr', 'fr_FR']) expect(given({ AINA_LANGUAGE })).toBe('AINA_LANGUAGE')
})

test('the scan finds what it is there to find', () => {
  expect(inCode("const a = process.env.AINA_NEW, b = env['AINA_B'], c = opts.env?.HOMEY")).toEqual([
    ...['AINA_NEW', 'HOMEY', 'AINA_B', 'AINA_B'],
  ])
  expect(inCode('const { AINA_C } = process.env')).toEqual(['AINA_C'])
  expect(inDeploy('    # AINA_D: "x"\n  user: "$AINA_E"')).toEqual(['AINA_E', 'AINA_D'])
})
