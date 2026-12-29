/**
 * Which test files need not run again: those that passed before with everything they can see as it is now.
 * What they can see is taken as more than they read, never less. It is the whole repo, but for
 *
 * - the other test files, which nothing loads;
 * - web/, for the server's tests, and what is built from it (web/dist), for all. Not its tsconfig.json: ui/'s and
 *   sdk/'s are made from it, and Bun reads those with their files.
 *
 * A test may still look at those: it lists the folders the code is in, names something in web/, or loads a file
 * that does. That is read from the code each time (`sight`), and such a test is given the whole repo.
 */
import { dirname, join } from 'node:path'

/** By path from the repo root. */
export type Texts = ReadonlyMap<string, string>
export type Repo = {
  /** A hash of what is in each file. */
  readonly files: ReadonlyMap<string, string>
  /** The text of the files that are code. */
  readonly code: Texts
  /** What else decides whether a test passes: the versions, the environment, the day. */
  readonly around: string
}

export const isTest = (file: string) => /\.test\.tsx?$/.test(file)

const listing = /\b(Glob|globSync|readdir\w*|opendir\w*|scandir|cp|cpSync|symlink\w*)\b|ls-files/
const ownFolder = /import\.meta|\bcwd\(\)|\brepoRoot\b|__dirname/
/** `web/src/…`, and `join(root, 'web', 'dist')`. onnxruntime-web/wasm is a package. */
const inWeb = /(?<![\w-])web\/|'web', '\w+'\)|\.\.', 'web'/

/** They list a folder and know where they are, but what they list is this and nothing else. */
export const listsOnly: Readonly<Record<string, string>> = {
  'server/src/actions/samples.ts': 'server/samples',
  'server/src/actions/skills.ts': 'skills',
  'server/src/isolate/confine.ts': '/proc',
  'server/src/migrations/migrate.ts': 'the migrations, and the data folder it is given',
  'server/src/terminal/macos.ts': 'app-kit/node_modules, and the workspaces it is given',
  'server/src/testing/backend.ts': 'the folder of a place it made',
  'server/src/testing/npm.ts': 'node_modules',
}

const withoutComments = (code: string) => code.replace(/^\s*(\/\*[\s\S]*?\*\/|\/\/.*)$/gm, '')

export function looksAround(file: string, code: string): boolean {
  const said = withoutComments(code)
  return inWeb.test(said) || (!(file in listsOnly) && listing.test(said) && ownFolder.test(said))
}

/** Every file of the repo named in the code: imported, or started by its path, as in `join(import.meta.dir, '..', 'main.ts')`. */
function named(file: string, code: string, all: Texts): string[] {
  return [...withoutComments(code).matchAll(/((?:'\.\.', *)*)['"`]([\w@./-]+)['"`]/g)].flatMap(
    ([, up = '', name = '']) => {
      if (!up && !name.startsWith('.') && !/\.tsx?$/.test(name)) return []
      const path = join('.', ...(up.match(/\.\./g) ?? []), name)
      const near = [join(dirname(file), path), ...(name.startsWith('.') ? [] : [join('server/src', path)])]
      const found = near.flatMap((p) => [p, `${p}.ts`, `${p}.tsx`, `${p}/index.ts`]).find((p) => all.has(p))
      return found ? [found] : []
    },
  )
}

export type Sight = { readonly everything: boolean; readonly tests: readonly string[] }

/** What a test can see besides what every test is given. */
export function sight(code: Texts): (test: string) => Sight {
  const known = new Map<string, readonly string[]>()
  const next = (file: string) => {
    const has = known.get(file) ?? named(file, code.get(file) ?? '', code)
    known.set(file, has)
    return has
  }
  const around = new Set([...code].filter(([file, text]) => looksAround(file, text)).map(([file]) => file))
  return (test) => {
    const seen = new Set([test])
    // A set hands out what is added to it on the way.
    for (const file of seen) for (const n of next(file)) seen.add(n)
    return { everything: [...seen].some((f) => around.has(f)), tests: [...seen].filter(isTest) }
  }
}

/** One key for each test. As long as it is the same, so is everything the test can see. */
export function keysOf(repo: Repo, tests: readonly string[]): Map<string, string> {
  const sees = sight(repo.code)
  const files = [...repo.files].sort(([a], [b]) => (a < b ? -1 : 1))
  const hash = (keep: (file: string) => boolean) => {
    const h = new Bun.CryptoHasher('sha256').update(repo.around)
    for (const [file, content] of files) if (keep(file)) h.update(`\0${file}\0${content}`)
    return h.digest('hex')
  }
  const all = hash(() => true)
  const common = {
    server: hash((f) => !isTest(f) && (!f.startsWith('web/') || /^web\/[^/]+\.json$/.test(f))),
    other: hash((f) => !isTest(f) && !f.startsWith('web/dist/')),
  }
  return new Map(
    tests.map((test) => {
      const { everything, tests: own } = sees(test)
      if (everything) return [test, all]
      const h = new Bun.CryptoHasher('sha256').update(common[test.startsWith('server/') ? 'server' : 'other'])
      for (const f of [...own].sort()) h.update(`\0${f}\0${repo.files.get(f)}`)
      return [test, h.digest('hex')]
    }),
  )
}

/** What a test may read of the environment, by itself or through a program it starts. */
export const decides =
  /^(AINA|BUN|NODE|VERIFY|GIT|DOCKER|LC|LD|DYLD|XDG|PLAYWRIGHT)_|^(PORT|TZ|LANG|HOME|USER|PATH|SHELL|TMPDIR|CI|TERM|PNPM|SYNC_SEEDS)$|COLOR$|_proxy$/i

/** The key a test passed with, and when. Nothing is kept of a test that did not. */
export type Passes = ReadonlyMap<string, { readonly key: string; readonly at: number }>

/** Whatever cannot be read passed never. */
export function readPasses(text: string): Passes {
  try {
    const all: unknown = JSON.parse(text)
    if (typeof all !== 'object' || all === null || Array.isArray(all)) return new Map()
    return new Map(
      Object.entries(all).flatMap(([test, it]: [string, unknown]) => {
        if (typeof it !== 'object' || it === null || !('key' in it) || !('at' in it)) return []
        const { key, at } = it
        return typeof key === 'string' && typeof at === 'number' && Number.isFinite(at) ? [[test, { key, at }]] : []
      }),
    )
  } catch {
    return new Map()
  }
}
export const writePasses = (passes: Passes) => JSON.stringify(Object.fromEntries(passes))

/** With one file left to run, a test in it that ends the process with 0 ends Bun as well, which then says all is well. */
export const finished = (printed: string) => /^Ran \d+ tests? across/m.test(Bun.stripANSI(printed))

/**
 * The test files that passed, of a `bun test` run with a JUnit report. The report leaves out an error outside any
 * test, also in a file whose tests all passed, and Bun only prints those. When the two do not add up to why it
 * failed, no file is said to have passed.
 */
export function passedIn(run: { report: string; printed: string; code: number | null }): string[] {
  if (!/<\/testsuites>\s*$/.test(run.report)) return []
  const suites = [...run.report.matchAll(/^ {2}<testsuite ([^>]*)>/gm)].map(([, given = '']) => ({
    file: given.match(/ file="([^"]*)"/)?.[1] ?? '',
    failures: Number(given.match(/ failures="(\d+)"/)?.[1] ?? 1),
  }))
  const clean = suites.filter((s) => s.failures === 0).map((s) => s.file)
  if (run.code === 0) return clean

  const threw: string[] = []
  let at = ''
  const lines = Bun.stripANSI(run.printed).split('\n')
  for (const line of lines) {
    // On GitHub each file is a group of its own.
    at = line.match(/^(?:::group::)?(\S+\.test\.tsx?):$/)?.[1] ?? at
    if (line === '# Unhandled error between tests') threw.push(at)
  }
  const said = (what: RegExp) => Number(lines.findLast((l) => what.test(l))?.match(/\d+/)?.[0] ?? 0)
  const failures = suites.reduce((n, s) => n + s.failures, 0)
  const explained = failures + threw.length > 0
  if (!explained || said(/^ *\d+ errors?$/) !== threw.length || said(/^ *\d+ fail$/) !== failures) return []
  return clean.filter((file) => !threw.includes(file))
}
