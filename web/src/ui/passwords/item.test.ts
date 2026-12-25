import { expect, test } from 'bun:test'
import {
  asKind,
  askedRows,
  hardToHide,
  type Item,
  refillFor,
  rowsOf,
  rowsSent,
  sentField,
  type TemplateName,
} from './item'

const names = {
  ...{ username: '帳號', password: '密碼', key: '金鑰', legalName: '中文姓名', surname: '姓', givenName: '名' },
  ...{ birthday: '生日', gender: '性別', nationality: '國籍', passport: '護照號碼', passportExpiry: '到期日' },
  ...{ nationalId: '身分證字號', phone: '電話', email: 'Email', address: '地址' },
} satisfies Record<TemplateName, string>

const stored: Item = {
  ...{ id: 'sec_1' as Item['id'], kind: 'login', name: 'Example', sites: ['www.example.com'], agents: true },
  ...{ updatedAt: '2026-01-01T00:00:00.000Z', header: null, prefix: null, agreed: [], refill: false, uses: [] },
  fields: [
    { id: 'u', name: '帳號', kind: 'text', role: 'username', value: 'ann' },
    { id: 'p', name: '密碼', kind: 'hidden', role: 'password', value: null },
  ],
}

test('a kind begins with its fields, and only the ones the decision names are hidden', () => {
  const hidden = (kind: Item['kind']) =>
    rowsOf(kind, null, names)
      .filter((r) => r.kind === 'hidden')
      .map((r) => r.name)
  expect([hidden('login'), hidden('identity'), hidden('custom'), hidden('key')]).toEqual([
    ['密碼'],
    ['護照號碼', '身分證字號'],
    [],
    ['金鑰'],
  ])
  expect(rowsOf('identity', null, names)).toHaveLength(12)
})

test('a new field without content is not sent, and a stored hidden one stays by being sent without it', () => {
  expect(rowsSent(rowsOf('identity', null, names), null)).toEqual([])
  const sent = rowsSent(rowsOf('login', stored, names), stored).map(sentField)
  expect(sent).toEqual([
    { id: 'u', name: '帳號', kind: 'text', role: 'username', value: 'ann' },
    { id: 'p', name: '密碼', kind: 'hidden', role: 'password' },
  ])
})

test('what is hidden is typed again when it could go somewhere new', () => {
  const at = (sites: readonly string[] | null, item: Item = stored) =>
    refillFor(item, { sites, header: '', prefix: '' })
  expect([at(['https://WWW.example.com/path']), at([])]).toEqual([null, null])
  expect([at(['other.example.com']), at(null)]).toEqual(['sites', 'sites'])
  const anywhere: Item = { ...stored, sites: null }
  expect([at(['a.example.com'], anywhere), at(['a.example.com'], { ...anywhere, refill: true })]).toEqual([
    null,
    'sites',
  ])
  const key: Item = { ...stored, kind: 'key', header: 'X-API-Key', prefix: '' }
  expect(refillFor(key, { sites: ['www.example.com'], header: 'Authorization', prefix: 'Bearer ' })).toBe('header')
})

test('text that becomes hidden stays as it is, without being typed again', () => {
  const [user] = rowsOf('login', stored, names)
  if (!user) throw new Error('no field')
  const hidden = asKind(user, 'hidden', stored)
  expect([hidden.value, rowsSent([hidden], stored).length, asKind(hidden, 'text', stored).value]).toEqual([
    '',
    1,
    'ann',
  ])
})

test('the fields an app asks for, by the words of the form', () => {
  expect(askedRows(['身分證字號', 'password'], names).map((r) => [r.name, r.role, r.kind])).toEqual([
    ['身分證字號', null, 'hidden'],
    ['密碼', 'password', 'hidden'],
  ])
})

test('a content that may be missed when a page writes it back', () => {
  expect(['', 'abc123', '1234', 'pässword'].map(hardToHide)).toEqual([false, false, true, true])
})
