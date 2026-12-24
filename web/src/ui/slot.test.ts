import { expect, test } from 'bun:test'
import { text as en } from '../languages/en'
import { text as ja } from '../languages/ja'
import { text as zhCN } from '../languages/zh-CN'
import { text as zhTW } from '../text'
import { atMark, marked } from './slot'

test('the page a line names is found whatever a language puts around it', () => {
  const lines = [zhTW, en, ja, zhCN].map((t) => t.history.describe.rename('行程', marked('「關西」行程')))
  expect(lines.map(atMark)).toEqual([
    ['把「行程」改名為「', '「關西」行程', '」'],
    ['Renamed “行程” to “', '「關西」行程', '”'],
    ['「行程」の名前を「', '「關西」行程', '」に変更'],
    ['把“行程”改名为“', '「關西」行程', '”'],
  ])
})

test('only the first is taken, and a line without one is whole', () => {
  const where = zhTW.history.describe.where(marked('花費'), null)
  expect(atMark(where + zhTW.history.describe.create(marked('花費')))).toEqual(['在「', '花費', '」建立「花費」'])
  expect(atMark('換了專案圖示')).toEqual(['換了專案圖示', null, ''])
})
