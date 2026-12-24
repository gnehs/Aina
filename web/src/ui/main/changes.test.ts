import { expect, test } from 'bun:test'
import type { Change } from '../../domain'
import { entriesOf, groupsOf, plainBlock, rangesOf } from './changes'

const block = (json: object, md = '') => ({ content: JSON.stringify(json), md })

test('a block is told in its words, without the signs of its Markdown', () => {
  const words = [
    { type: 'text', text: '晚餐後走到', styles: {} },
    { type: 'text', text: '梅田', styles: { bold: true } },
    { type: 'link', href: 'https://example.com', content: [{ type: 'text', text: '看夜景', styles: {} }] },
  ]
  expect(plainBlock(block({ type: 'heading', props: { level: 2 }, content: words }))).toEqual({
    mark: 'heading',
    text: '晚餐後走到梅田看夜景',
  })
  const todo = (checked: boolean) => plainBlock(block({ type: 'checkListItem', props: { checked }, content: words }))
  expect([todo(false)?.mark, todo(true)?.mark]).toEqual(['todo', 'done'])
  expect(plainBlock(null)).toBeNull()
  expect(plainBlock(block({ type: 'embed' }, '![](aina://database/nd_1?view=v)'))?.embeds).toBe('nd_1')
})

test('the cells of a table and the items below an item are part of it', () => {
  const text = (t: string) => [{ type: 'text', text: t, styles: {} }]
  const cell = (t: string) => ({ type: 'tableCell', content: text(t) })
  const table = { type: 'tableContent', rows: [{ cells: [cell('項目'), cell('金額')] }, { cells: [cell('機票')] }] }
  expect(plainBlock(block({ type: 'table', content: table }))?.text).toBe('項目 金額 機票')
  const nested = { type: 'bulletListItem', content: text('行李'), children: [{ content: text('護照') }] }
  expect(plainBlock(block(nested))?.text).toBe('行李 護照')
})

test('cells side by side are one range, by sheet, and what does not touch stays apart', () => {
  const cells = ['A17', 'B17', 'A16', 'A18', 'B18', 'D2'].map((c) => `工作表1!${c}`)
  expect(rangesOf([...cells, '花費!AA9', '花費!AB9'])).toEqual([
    { tab: '工作表1', ranges: ['D2', 'A16', 'A17:B18'] },
    { tab: '花費', ranges: ['AA9:AB9'] },
  ])
})

const change = (id: string, more: Partial<Change> = {}): Change =>
  ({
    id,
    kind: 'content',
    at: '2026-12-23T10:00:00.000Z',
    actor: { kind: 'human', userId: 'usr_1', name: '小安' },
    via: { kind: 'web' },
    action: 'tree.rename_node',
    reason: null,
    reasonIsClaim: false,
    model: null,
    groupId: 'g1',
    undoes: [],
    detail: null,
    rows: [],
    ...more,
  }) as Change

test('uploads in a row and the steps of one thing Aina did are one line; what an agent says twice is not', () => {
  const upload = { action: 'files.upload' }
  const file = (id: string) => ({ rows: [{ table: '_aina_files', key: [id], node: null, before: null, after: null }] })
  const sample = { reason: '建立範例專案' }
  const claim = { reason: '你說想看夜景', reasonIsClaim: true }
  const kinds = entriesOf([
    change('1'),
    change('2', { ...upload, ...file('a') }),
    change('3', { ...upload, ...file('b') }),
    change('v2', { ...upload, ...file('a') }),
    change('4', { ...upload, groupId: 'g2' }),
    change('5', claim),
    change('6', claim),
    change('7', sample),
    change('8', sample),
    change('9', sample),
  ]).map((e) => (e.kind === 'one' ? e.change.id : `${e.kind} ${e.changes.map((c) => c.id).join('')}`))
  expect(kinds).toEqual(['1', 'uploads 23', 'v2', '4', '5', '6', 'reason 789'])
})

test('a group is offered to be undone at its edits, never at the event of a project renamed', () => {
  const renamed = change('r', { kind: 'event', detail: { change: 'renamed', from: '旅行', to: '京都' } })
  const list = [renamed, change('1'), change('2')]
  expect([...groupsOf(list, list)]).toEqual([['1', 'g1']])
  expect(groupsOf([renamed, change('1')], list).size).toBe(0)
})

test('a group is offered to be undone at its edits, never at whom an app was opened to', () => {
  const opened = change('o', {
    kind: 'event',
    detail: {
      ...{ change: 'app_connections', node: 'nod_1', title: '相簿', how: 'chosen', withdrawn: [] },
      agreed: [{ name: 'immich', host: '192.168.1.20:2283' }],
    },
  })
  const list = [opened, change('1'), change('2')]
  expect([...groupsOf(list, list)]).toEqual([['1', 'g1']])
  expect(groupsOf([opened, change('1')], list).size).toBe(0)
})
