import { expect, test } from 'bun:test'
import { refsOf } from './refs'
import { a1 } from './wire'

const shown = (formula: string) =>
  refsOf(formula).map(({ tab, rows, cols }) => {
    const at = rows && cols ? `${a1(rows[0], cols[0])}:${a1(rows[1], cols[1])}` : rows ? `rows ${rows}` : `cols ${cols}`
    return tab === null ? at : `${tab}!${at}`
  })

test('a formula names cells, ranges, whole rows and columns, on any tab', () => {
  for (const [formula, want] of [
    ['=A5', ['A5:A5']],
    ['=$C$10+b2*2', ['C10:C10', 'B2:B2']],
    ['=SUM(D8:B2,A:C,$3:5)', ['B2:D8', 'cols 0,2', 'rows 2,4']],
    ['=工作表1!A5&"!"', ['工作表1!A5:A5']],
    ["=SUM('五月 (舊)'!A1:B2)-'it''s'!C3", ['五月 (舊)!A1:B2', "it's!C3:C3"]],
    ['=SUMIF(清單!$C$2:$C$8,"住宿",清單!$D$2:$D$8)', ['清單!C2:C8', '清單!D2:D8']],
    ['=LOG10(A1)+ATAN2(1,2)', ['A1:A1']],
    ['=INDIRECT("A5")&"B2 ""C3"""', []],
    ['=Q1_total+總額+TRUE', []],
    ['=IF(A1>=B2,-C3,1/D4)', ['A1:A1', 'B2:B2', 'C3:C3', 'D4:D4']],
    ['=#REF!+A1', ['A1:A1']],
    ["=[nd_1]工作表1!A4:A6+'[nd_1]五月 1'!B2", ['工作表1!A4:A6', '五月 1!B2:B2']],
  ] as const) {
    expect(shown(formula), formula).toEqual([...want])
  }
})
