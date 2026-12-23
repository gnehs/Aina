import { expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { repoRoot } from './compose'
import { boundariesOf, judge, type Named, readReport, skippedEverywhere, unreadableRows } from './isolation'

const table = [
  '| 編號 | 不能碰到什麼 | 測試 | 狀態 |',
  '|---|---|---|---|',
  '| T1 | 資料庫 | `terminal/host.test.ts`「a」、「b」、`compose.yaml:1`「not a test」 | 有測試 |',
  '| A1 | 登入 | `web/scripts/verify-apps.ts` 的「惡意 APP」步驟 | 有測試 |',
  '| N1 | 別的網址 | `[work-in-place] terminal/door.test.ts`「c」 | 有測試，未併入 |',
  '| N2 | 後端 | 決定 28 | 還沒做 |',
  '| T9 | 一人一個 | `terminal/host.test.ts`「each %s has one」 | 擋不住，見「別的地方」 |',
  '| R1 | 刪除 | `projects/delete.test.ts`「d」 | 有測試 |',
  '| P9 | 空話 | 看過了 | 有測試 |',
  '| G1 | 缺口 | `terminal/host.test.ts`「z」 | 沒有 |',
].join('\n')

test('a row that names a test is all it takes, and the gaps are not asked for', () => {
  const rows = boundariesOf(table)
  expect(rows.map((r) => [r.id, r.tests.map((t) => `${t.branch ?? ''}:${t.file}:${t.name}`)])).toEqual([
    ['T1', [':terminal/host.test.ts:a', ':terminal/host.test.ts:b']],
    ['A1', [':web/scripts/verify-apps.ts:惡意 APP']],
    ['N1', ['work-in-place:terminal/door.test.ts:c']],
    ['N2', []],
    ['T9', [':terminal/host.test.ts:each %s has one']],
    ['R1', [':projects/delete.test.ts:d']],
    ['P9', []],
  ])
})

test.each([
  ['a number in bold', '| **D1** | 資料庫 | `terminal/host.test.ts`「a」 | 有測試 |'],
  ['a number with something after it', '| T2 (projects) | 資料庫 | `terminal/host.test.ts`「a」 | 有測試 |'],
  ['a small letter', '| t2 | 資料庫 | `terminal/host.test.ts`「a」 | 有測試 |'],
  ['no number at all', '|  | 資料庫 | `terminal/host.test.ts`「a」 | 有測試 |'],
  ['a row that does not end', '| T2 | 資料庫 | `terminal/host.test.ts`「a」 | 有測試'],
  ['no space around it', '|T2| 資料庫 | `terminal/host.test.ts`「a」 | 有測試 |'],
])('a row that is not understood is an error, not a row less: %s', (_, bad) => {
  expect(unreadableRows(`${table}\n${bad}`)).toEqual([bad])
  expect(() => boundariesOf(`${table}\n${bad}`)).toThrow('讀不懂')
})

test('a number is also looked for in a table that has no column for it, and words are left alone', () => {
  const other = '\n\n| 情況 | 結果 |\n|---|---|\n'
  expect(unreadableRows(`${table}${other}| 沒有瀏覽器 | 不提供 |\n| APP 的建置 | 子程序 |\n| npm 套件 | 無 |`)).toEqual(
    [],
  )
  expect(unreadableRows(`${table}${other}| *F1* 沒有瀏覽器 | 不提供 |`)).toHaveLength(1)
})

test('held only when every named test ran and passed: skipped, missing and failed are all broken', () => {
  const of = (...states: ('passed' | 'failed' | 'skipped')[][]) => {
    const seen = states.flatMap((s, i) =>
      s.map((state) => ({ file: 'terminal/host.test.ts', name: ['a', 'b'][i] ?? '', state })),
    )
    return judge(boundariesOf(table), seen)[0]?.state
  }
  expect(of(['passed'], ['passed'])).toBe('held')
  expect(of(['skipped', 'passed'], ['passed'])).toBe('held')
  expect(of(['passed'], ['skipped'])).toBe('broken')
  expect(of(['passed'])).toBe('broken')
  expect(of(['passed', 'failed'], ['passed'])).toBe('broken')
  const step = { file: 'web/scripts/verify-apps.ts', name: '惡意 APP：拿不到 cookie', state: 'passed' } as const
  expect(judge(boundariesOf(table), [step]).map((v) => v.state)).toEqual([
    'broken',
    'held',
    'later',
    'untested',
    'broken',
    'broken',
    'broken',
  ])
  const each = (who: string, state: 'passed' | 'skipped') => ({
    file: 'terminal/host.test.ts',
    name: `each ${who} has one`,
    state,
  })
  const t9 = (...seen: ReturnType<typeof each>[]) => judge(boundariesOf(table), seen).find((v) => v.id === 'T9')?.state
  expect(t9(each('person', 'passed'), each('agent', 'passed'))).toBe('open')
  expect(t9(each('person', 'passed'), each('agent', 'skipped'))).toBe('broken')
})

test('reads what bun wrote, and finds what was skipped everywhere', () => {
  const xml = `<testsuites><testsuite name="x">
    <testcase name="says &quot;no&quot; &amp; goes" classname="one" file="src/a.test.ts" />
    <testcase name="b" classname="a Mac" file="src/a.test.ts"><skipped /></testcase>
    <testcase name="c" classname="" file="src/a.test.ts"><skipped /></testcase>
    <testcase name="d" file="src/a.test.ts"><failure type="AssertionError" /></testcase>
  </testsuite></testsuites>`
  const seen = readReport(xml)
  expect(seen.map((s) => [s.name, s.state])).toEqual([
    ['says "no" & goes', 'passed'],
    ['b', 'skipped'],
    ['c', 'skipped'],
    ['d', 'failed'],
  ])
  expect(() => readReport(xml.slice(0, xml.length / 2))).toThrow('no whole report')
  expect(skippedEverywhere(seen).map((s) => s.name)).toEqual(['c'])
  expect(skippedEverywhere([...seen, { file: 'a.test.ts', name: 'c', state: 'passed' }])).toEqual([])
})

/** As it is written, or as one of those a test.each or a loop makes: `%s` and `${...}` stand for anything. */
function isNamedIn(source: string, name: string, whole: boolean): boolean {
  // Up to the end of the name: one that goes on is another test, and the run would not find this one.
  if (whole ? ["'", '`', '"'].some((end) => source.includes(`${name}${end}`)) : source.includes(name)) return true
  const made = source.match(/(['`"])(?:(?!\1|\n).)*(?:%s|\$\{[^}]*\})(?:(?!\1|\n).)*\1/g) ?? []
  return made.some((quoted) => {
    const fixed = quoted.slice(1, -1).split(/%s|\$\{[^}]*\}/)
    if (fixed.join('').length < 12) return false
    return new RegExp(`^${fixed.map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+')}$`).test(name)
  })
}

const doc = () => boundariesOf(readFileSync(join(repoRoot, 'docs/architecture/isolation.md'), 'utf8'))
const isThere = (t: Named) => {
  const path = join(repoRoot, t.file.startsWith('web/') ? '' : 'server/src', t.file)
  return existsSync(path) && isNamedIn(readFileSync(path, 'utf8'), t.name, !t.file.startsWith('web/'))
}
const named = (which: (t: Named) => boolean) =>
  doc().flatMap((b) => b.tests.filter(which).map((t) => `${b.id} ${t.file}「${t.name}」`))

test('every test the document names, and that is not on another branch, is there under that name', () => {
  expect(named((t) => t.branch === null && !isThere(t))).toEqual([])
})

test('a row may name a group: then all in it have to pass, and none is as if it never ran', () => {
  const rows = boundariesOf('| R1 | 人 | `projects/delete.test.ts`「who may」 | 有測試 |')
  const one = (name: string, state: 'passed' | 'failed' | 'skipped', within = 'deleting > who may') => ({
    ...{ file: 'projects/delete.test.ts', name, state, within },
  })
  const of = (...seen: ReturnType<typeof one>[]) => judge(rows, seen)[0]?.state
  expect(of(one('a', 'passed'), one('b', 'passed'))).toBe('held')
  expect(of(one('a', 'passed'), one('b', 'failed'))).toBe('broken')
  expect(of(one('a', 'passed'), one('b', 'skipped'))).toBe('broken')
  expect(of(one('a', 'passed', 'who may not'))).toBe('broken')
})

test('a test that is here does not wait for its branch any more: nobody would run it', () => {
  expect(named((t) => t.branch !== null && isThere(t))).toEqual([])
})

test('no two rows have the same number: two branches may each have taken the next one', () => {
  const numbers = doc().map((row) => row.id)
  expect(numbers.filter((number, i) => numbers.indexOf(number) !== i)).toEqual([])
})

test('a row that says it has a test names it', () => {
  expect(
    doc()
      .filter((b) => b.says.startsWith('有測試') && !b.tests.length)
      .map((b) => b.id),
  ).toEqual([])
})

test('a row that names a test file says which of its tests', () => {
  const rows = readFileSync(join(repoRoot, 'docs/architecture/isolation.md'), 'utf8')
    .split('\n')
    .filter((line) => /^\| (?!G)[A-Z]\d+ \|/.test(line))
  expect(rows.flatMap((line) => line.match(/`[^`]*\.test\.ts`(?!「)/g) ?? [])).toEqual([])
})
