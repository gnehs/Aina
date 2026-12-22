import { describe, expect, test } from 'bun:test'
import { mentions } from './query'
import { statementOf } from './statement'

const why = (sql: string) => {
  const s = statementOf(sql)
  return s.ok ? s.sql : s.why
}

describe('what SQLite is handed', () => {
  test('is one statement that reads, without its comments', () => {
    expect(why('SELECT 1')).toBe('SELECT 1')
    expect(why('  /* a; b */ select 1 -- ; attach\n ; ')).toBe('select 1')
    expect(why('WITH x AS (SELECT 1) SELECT * FROM x;')).toBe('WITH x AS (SELECT 1) SELECT * FROM x')
    expect(why("VALUES (1, 'a;b', X'00', 1.5e+3)")).toBe("VALUES (1, 'a;b', X'00', 1.5e+3)")
    expect(why("SELECT data ->> '$.a?' FROM [a;b]")).toBe("SELECT data ->> '$.a?' FROM [a;b]")
  })

  test('never starts with anything else', () => {
    for (const sql of [
      "ATTACH '/x' AS y",
      "/**/ATTACH '/x' AS y",
      "--\rSELECT 1\nATTACH '/x' AS y",
      "VACUUM INTO '/x'",
      'PRAGMA query_only = OFF',
      'EXPLAIN SELECT 1',
      'selected',
      '"select" 1',
    ]) {
      expect(why(sql)).toBe('notRead')
    }
  })

  test('refuses a second statement, an open quote, a parameter and nothing at all', () => {
    expect(why("SELECT 1; ATTACH '/x' AS y")).toBe('many')
    expect(why('SELECT 1;/* */;SELECT 2')).toBe('many')
    expect(why("SELECT 'a")).toBe('unclosed')
    expect(why('SELECT "a')).toBe('unclosed')
    for (const p of ['?', '?1', ':a', '@a', '$a']) expect(why(`SELECT ${p}`)).toBe('parameter')
    for (const nothing of [' ', ';', '-- x', '/* x']) expect(why(nothing)).toBe('empty')
    expect(why(`SELECT "Load_Extension"('/x')`)).toBe('forbidden')
  })

  test('has names that can only be names', () => {
    expect(why('SELECT "金額", "a""b", "c`d" FROM t')).toBe('SELECT `金額`, `a"b`, `c``d` FROM t')
    expect(why(`SELECT '"金額"'`)).toBe(`SELECT '"金額"'`)
  })
})

test('a table is copied for every way its name can be written', () => {
  for (const sql of ['from 開銷', 'FROM "開銷"', "FROM '開銷'", 'FROM[開銷]', 'FROM `開銷`']) {
    expect(mentions(sql, '開銷')).toBe(true)
  }
  expect(mentions('from TRIPS', 'Trips')).toBe(true)
  expect(mentions('from "it""s `a`"', 'it"s `a`')).toBe(true)
  expect(mentions("from 'it''s'", "it's")).toBe(true)
  expect(mentions('from "a]"', 'a]')).toBe(true)
  expect(mentions('from 開銷', '景點', 'nd_1')).toBe(false)
})
