import { describe, expect, test } from 'bun:test'
import type { CellValue, Column } from '../../../../../server/src/kinds/database/model'
import { type Clip, type Grabbed, parseTsv, putCells, readClip, toTsv } from './clipboard'
import { carried, layOut, namesIn, readSpots } from './paste'

const column = (id: string, type: Column['type'], more: Partial<Column> = {}): Column => ({
  id,
  name: id,
  type,
  options: [],
  ...more,
})
const option = (id: string, name: string) => ({ id, name, color: 'gray' as const })
const name = column('name', 'text')
const price = column('price', 'number')
const day = column('day', 'date')
const kind = column('kind', 'select', { options: [option('opt_a', '景點'), option('opt_b', '美食')] })
const tags = column('tags', 'multi', { options: [option('opt_c', '早上'), option('opt_d', '付費、預約')] })
const place = column('place', 'relation', {
  target: 'tbl_1',
  to: { node: 'nd_1', database: '地點', table: '地點', label: '地點' },
  refs: [{ id: 'row_1', name: '京都' }],
})
const paid = column('paid', 'bool')

const board = () => {
  const held = new Map<string, string>()
  return {
    setData: (k: string, v: string) => held.set(k, v),
    getData: (k: string) => held.get(k) ?? '',
  }
}
const target = (columns: readonly Column[], more = {}) => ({
  ...{ projectId: 'prj_1', nodeId: 'nd_2', line: 0, columns, height: 1, width: 1 },
  ...more,
})
/** What a paste puts where, by line and column. */
function pasted(clip: Clip, columns: readonly Column[], more = {}) {
  const { spots, ...rest } = layOut(clip, target(columns, more))
  const { placed, missed } = readSpots(spots, new Map(columns.map((c) => [c.id, c])), 2026)
  return {
    ...rest,
    spots,
    placed: placed.map((p): unknown[] => [p.line, p.column.id, p.value]),
    missed: missed.map((m) => [m.line, m.column.id, m.words, m.why]),
  }
}
const words = (text: string): Clip => ({ words: parseTsv(text), cells: null })
const copied = (columns: readonly Column[], rows: (CellValue | null)[][], more: Partial<Grabbed> = {}): Clip => {
  const data = board()
  putCells(data, { projectId: 'prj_1', nodeId: 'nd_2', columns, rows, ...more })
  const clip = readClip(data)
  if (!clip) throw new Error('nothing was copied')
  return clip
}

describe('tab-separated text', () => {
  test.each([
    [
      [
        ['a', 'b'],
        ['', 'c'],
      ],
    ],
    [
      [
        ['一行\n兩行', 'x\ty'],
        ['他說 "好"\n走了', ''],
      ],
    ],
    [
      [
        ['"引號"', "it's"],
        ['=1+1', ' 空格 '],
      ],
    ],
    [[['']]],
    [
      [
        ['', ''],
        ['', ''],
      ],
    ],
  ])('comes back as it went out: %j', (table) => {
    expect(parseTsv(toTsv(table))).toEqual(table)
  })

  test('as Excel and Google Sheets write it', () => {
    expect(parseTsv('清水寺\t1,200\r\n"第一行\n第二 ""行"""\t5\r\n')).toEqual([
      ['清水寺', '1,200'],
      ['第一行\n第二 "行"', '5'],
    ])
    expect(parseTsv('"5 吋\t"好"')).toEqual([['"5 吋', '"好"']])
  })

  test('two million characters of quotes take no time', () => {
    const start = performance.now()
    parseTsv('"a\t'.repeat(600_000))
    expect(performance.now() - start).toBeLessThan(1500)
  })
})

describe('pasting', () => {
  test('words become what each column holds, and what does not fit is told', () => {
    const r = pasted(words('清水寺\t1,200\t2026/4/1\t美食\t是\n嵐山\t約一千\t4/2\t交通\t\n'), [
      name,
      price,
      day,
      kind,
      paid,
    ])
    expect(r.placed).toEqual([
      ...[
        [0, 'name', '清水寺'],
        [0, 'price', 1200],
        [0, 'day', '2026-04-01'],
        [0, 'kind', 'opt_b'],
        [0, 'paid', true],
      ],
      ...[
        [1, 'name', '嵐山'],
        [1, 'day', '2026-04-02'],
        [1, 'paid', null],
      ],
    ])
    expect(r.missed).toEqual([
      [1, 'price', '約一千', 'format'],
      [1, 'kind', '交通', 'option'],
    ])
  })

  test('one cell fills what is selected, a block repeats where it fits, and otherwise keeps its size', () => {
    expect(pasted(words('x'), [name, tags], { height: 3 }).down).toBe(3)
    expect(pasted(words('a\nb'), [name], { height: 4 }).placed.map((p) => p[2])).toEqual(['a', 'b', 'a', 'b'])
    expect(pasted(words('a\nb'), [name], { height: 3 }).down).toBe(2)
  })

  test('columns past the last one are told, with what was in them', () => {
    expect(pasted(words('a\t1\tb\tc'), [name, price]).cut).toEqual({ columns: 2, words: ['b', 'c'] })
  })

  test('a cell of the same database is itself: ids and all', () => {
    const r = pasted(copied([kind, tags, place], [['opt_a', ['opt_d', 'opt_c'], ['row_9']]]), [kind, tags, place])
    expect(r.placed.map((p) => p[2])).toEqual(['opt_a', ['opt_d', 'opt_c'], ['row_9']])
  })

  test('options go to another column or database by name, one with a comma in it as one', () => {
    const other = column('tags', 'multi', { options: [option('opt_x', '付費、預約'), option('opt_c', '晚上')] })
    const from = copied([tags], [[['opt_d']], [['opt_c']]], { nodeId: 'nd_other' })
    const r = pasted(from, [other])
    expect(r.placed).toEqual([[0, 'tags', ['opt_x']]])
    expect(r.missed).toEqual([[1, 'tags', '早上', 'option']])
  })

  test('rows and files are looked up by name unless they came as themselves', () => {
    const { spots } = layOut(words('京都\n奈良、大阪'), target([place]))
    expect([...(namesIn(spots).get('place') ?? [])]).toEqual(['京都', '奈良、大阪', '奈良', '大阪'])
    const link = copied([place], [[['row_1']]], { nodeId: 'nd_other' })
    const from = layOut(link, target([place])).spots
    expect(namesIn(from).size).toBe(0)
    expect(carried(from).get('place')).toEqual([{ id: 'row_1', name: '京都' }])
    // Another project has files of its own: there the same name may be there, the same id is not.
    const file = column('file', 'file', { refs: [{ id: 'fl_1', name: '票.pdf' }] })
    const far = layOut(copied([file], [[['fl_1']]], { projectId: 'prj_2' }), target([file])).spots
    expect([...(namesIn(far).get('file') ?? [])]).toEqual(['票.pdf'])
  })

  test('nothing goes in a column that is filled from elsewhere', () => {
    const back = column('back', 'relation', { inverseOf: { column: 'x', name: '地點' } })
    expect(pasted(words('京都'), [back]).missed).toEqual([[0, 'back', '京都', 'readOnly']])
    expect(pasted(words('\t'), [back, name]).missed).toEqual([])
  })

  test.each(['{', '[]', '{"projectId":"p","nodeId":"n","columns":[{}],"rows":[[1]]}', 'null'])(
    'something else under our name is taken for its words: %s',
    (json) => {
      const data = board()
      data.setData('application/x-aina-cells', json)
      data.setData('text/plain', '清水寺')
      expect(readClip(data)).toEqual({ words: [['清水寺']], cells: null })
    },
  )
})
