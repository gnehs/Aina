/**
 * Which tests hold which boundary, read from docs/architecture/isolation.md. A row of its tables that names
 * a test as `file`「name」 is all it takes for that test to be run and counted; nothing is listed here.
 */

export type Named = {
  /** From server/src, or from the repo root for those in web/. */
  readonly file: string
  readonly name: string
  /** The branch it is still on. Such a test is named for later and not asked for yet. */
  readonly branch: string | null
}
export type Boundary = {
  readonly id: string
  readonly what: string
  readonly tests: readonly Named[]
  readonly says: string
}
/** Every state a test can be reported in, from each place it ran. */
export type Seen = {
  readonly file: string
  readonly name: string
  readonly state: 'passed' | 'failed' | 'skipped'
  /** The groups it is in. */
  readonly within?: string
}

/** Rows of the gaps (G) say what is missing, so what they name does not exist yet. */
const row = /^\| ([A-FH-Z]\d+) \|(.*)\|\s*$/
const gap = /^\| G\d+ \|/
const file = /`(?:\[([\w-]+)\] )?((?:web\/scripts\/)?[\w/.-]+\.(?:test\.ts|ts))`/

/**
 * Rows that should have a number and have none that can be read. Passed over, they would take their tests out
 * of the check without anyone noticing. Looked for in the tables whose first column is the number, and anywhere
 * else a row starts with something like one.
 */
export function unreadableRows(doc: string): string[] {
  let numbered = false
  return doc.split('\n').filter((line) => {
    if (!line.trimStart().startsWith('|')) {
      numbered = false
      return false
    }
    const first = line.trimStart().slice(1).split('|')[0]?.trim() ?? ''
    if (first === '編號') {
      numbered = true
      return false
    }
    if (/^:?-+:?$/.test(first) || row.test(line) || gap.test(line)) return false
    return numbered || /^[^\p{L}\d]*[A-Z]\d+(?![\p{L}\d])/u.test(first)
  })
}

export function boundariesOf(doc: string): Boundary[] {
  const lost = unreadableRows(doc)
  if (lost.length) throw new Error(`讀不懂這些列的編號：\n${lost.map((l) => l.slice(0, 80)).join('\n')}`)
  return doc.split('\n').flatMap((line) => {
    const [, id, cells] = line.match(row) ?? []
    if (!id || !cells) return []
    const columns = cells.split('|').map((c) => c.trim())
    const tests = columns.flatMap((column) => {
      // A name belongs to the last file before it, in the same column, that a test can be in.
      let at: { file: string; branch: string | null } | null = null
      const named: Named[] = []
      for (const part of column.match(/`[^`]*`|「[^」]*」/g) ?? []) {
        if (part.startsWith('「')) {
          if (at) named.push({ ...at, name: part.slice(1, -1) })
          continue
        }
        const [, branch = null, path = ''] = part.match(file) ?? []
        at = /\.test\.ts$|^web\/scripts\//.test(path) ? { file: path, branch } : null
      }
      return named
    })
    return [{ id, what: columns[0] ?? '', tests, says: columns.at(-1) ?? '' }]
  })
}

const unescaped = (s: string) =>
  s
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')

/** What `bun test --reporter=junit` wrote. All of it: a test missing from half a report would seem never run. */
export function readReport(xml: string): Seen[] {
  if (!/<testsuites[\s\S]*<\/testsuites>\s*$/.test(xml)) throw new Error('bun test left no whole report')
  return [...xml.matchAll(/<testcase ([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)].map(([, given = '', , inside = '']) => {
    const attribute = (name: string) => unescaped(given.match(new RegExp(`(?:^| )${name}="([^"]*)"`))?.[1] ?? '')
    const state = /<(failure|error)/.test(inside) ? 'failed' : /<skipped/.test(inside) ? 'skipped' : 'passed'
    return {
      file: attribute('file').replace(/^(\.\/)?src\//, ''),
      name: attribute('name'),
      state,
      within: attribute('classname'),
    }
  })
}

export type Verdict = {
  readonly id: string
  readonly what: string
  /** `open`: the document says it cannot be kept out, and the tests of what is left of it passed. */
  readonly state: 'held' | 'open' | 'broken' | 'later' | 'untested'
  readonly why: readonly string[]
}

/** By its own name, or by that of a group, which is every test in it. `%s` stands for what test.each puts there. A step of a script in web/ says more after its name. */
const isNamed = ({ file, name }: Named, s: Seen) => {
  if (s.file !== file) return false
  if (s.within?.split(' > ').includes(name)) return true
  const [head = '', ...tail] = name.split('%s')
  if (!tail.length) return s.name === name || (file.startsWith('web/') && s.name.startsWith(name))
  return s.name.startsWith(head) && s.name.endsWith(tail.at(-1) ?? '')
}

export function judge(boundaries: readonly Boundary[], seen: readonly Seen[]): Verdict[] {
  return boundaries.map(({ id, what, tests, says }) => {
    const now = tests.filter((t) => t.branch === null)
    const why = now.flatMap((t) => {
      const it = seen.filter((s) => isNamed(t, s))
      if (it.some((s) => s.state === 'failed')) return [`沒過：${t.file}「${t.name}」`]
      const left = it.filter((s) => s.state === 'skipped' && !it.some((o) => o.name === s.name && o.state === 'passed'))
      if (it.length && !left.length) return []
      return [`${it.length ? '被跳過' : '沒有執行'}：${t.file}「${t.name}」`]
    })
    if (why.length) return { id, what, state: 'broken', why }
    if (now.length) {
      const more = [...(says === '有測試' ? [] : [says]), ...(tests.length > now.length ? ['還有測試在別的分支'] : [])]
      return { id, what, state: says.startsWith('擋不住') ? 'open' : 'held', why: more }
    }
    // The word alone is no test: a row that claims one has to name it.
    if (says.startsWith('有測試') && !tests.length)
      return { id, what, state: 'broken', why: ['寫著有測試，但沒有寫是哪一個'] }
    return tests.length ? { id, what, state: 'later', why: [says] } : { id, what, state: 'untested', why: [says] }
  })
}

/**
 * Skipped wherever it was run, also when no row asks for it. Not counted is what only a Mac can try, which
 * says so in its name or its group: that is for development, and `bun run test` on a Mac runs it.
 */
export function skippedEverywhere(seen: readonly Seen[]): Seen[] {
  const ran = new Set(seen.filter((s) => s.state !== 'skipped').map((s) => `${s.file} ${s.name}`))
  const all = new Map(seen.map((s) => [`${s.file} ${s.name}`, s]))
  return [...all].flatMap(([key, s]) => (ran.has(key) || /\bMac\b|macOS/.test(`${s.within} ${s.name}`) ? [] : [s]))
}
