import { expect, test } from 'bun:test'
import { unnamedAfterHas } from './styles'

test('a rule that styles something beside or inside a :has() has to name it', () => {
  const costly = [
    '.dialog:has(>.close)>*',
    '.aside:has(>.detail)>:not(.detail)',
    '.grid[data-size="split"]:has(>.image:first-child)>:last-child',
    '.node:has(.block)>:first-child:before',
    ':root:not([data-look="a"]) .main:has(>.aside) *',
    '.a:has(.b:not(:has(.c)))+:is(:hover,.d)',
  ]
  const fine = [
    '.dialog:has(>.close)>.title',
    '.dialog:has(>.close)>.title+.body',
    '.row:has(>input:checked)',
    '.row:has(.a:checked):before',
    '.row:not(:has(.a .b)):hover',
    '.row:has(>.a)>:is(.b,.c)',
    '.row:has(>.a)>[data-x="1"]',
    '.row:has(>.a) dd',
    '.crumb>.icon:has(+.dot)',
    '.dialog>*',
    '.panel:has(input:focus-visible) &',
  ]
  expect(costly.filter((s) => !unnamedAfterHas(s))).toEqual([])
  expect(fine.filter(unnamedAfterHas)).toEqual([])
})
