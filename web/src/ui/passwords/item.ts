/** An item of the password manager as its form holds it (docs/decisions/65). */
import type { Input, Output } from '../../api/contract'

export type Item = Output<'secrets.mine'>['secrets'][number]
export type ItemValues = Input<'secrets.save_mine'>
export type Kind = Item['kind']
type Sent = ItemValues['fields'][number]
export type FieldKind = Sent['kind']
type Role = NonNullable<Sent['role']>

export const kinds = ['login', 'identity', 'custom', 'key'] as const satisfies readonly Kind[]
export const maxFields = 30

/** What a field can be called from the start, by what it is. The names are the reader's (text.ts). */
export type TemplateName =
  | 'username'
  | 'password'
  | 'key'
  | 'legalName'
  | 'surname'
  | 'givenName'
  | 'birthday'
  | 'gender'
  | 'nationality'
  | 'passport'
  | 'passportExpiry'
  | 'nationalId'
  | 'phone'
  | 'email'
  | 'address'

const templates: Readonly<Record<Kind, readonly (TemplateName | null)[]>> = {
  login: ['username', 'password'],
  identity: [
    'legalName',
    'surname',
    'givenName',
    'birthday',
    'gender',
    'nationality',
    'passport',
    'passportExpiry',
    'nationalId',
    'phone',
    'email',
    'address',
  ],
  custom: [null],
  key: ['key'],
}
const hidden: ReadonlySet<TemplateName> = new Set(['password', 'key', 'passport', 'nationalId'])
const roleOf = (name: TemplateName): Role | null =>
  name === 'username' || name === 'password' || name === 'key' ? name : null

export type Row = {
  /** Of the form alone. */
  readonly key: string
  readonly id?: string | undefined
  readonly role: Role | null
  readonly name: string
  readonly kind: FieldKind
  /** What is typed. Empty in a hidden field that is stored: it stays. */
  readonly value: string
}

/** Another field somebody adds. Hidden until they say that agents may read it. */
export const blankRow = (key: string): Row => ({ key, role: null, name: '', kind: 'hidden', value: '' })

const templateRow = (name: TemplateName | null, kind: Kind, names: Record<TemplateName, string>, i: number): Row => {
  if (name === null) return { ...blankRow(`t${i}`), kind: 'text' }
  const role = kind === 'login' || kind === 'key' ? roleOf(name) : null
  return { key: `t${i}`, role, name: names[name], kind: hidden.has(name) ? 'hidden' : 'text', value: '' }
}

/** What an app asks for, as fields of a new login that has them. `username` and `password` go by the reader's words. */
export function askedRows(asked: readonly string[], names: Record<TemplateName, string>): Row[] {
  return asked.map((wanted, i) => {
    const key = `a${i}`
    if (wanted === 'username' || wanted === 'password') {
      return { key, role: wanted, name: names[wanted], kind: hidden.has(wanted) ? 'hidden' : 'text', value: '' }
    }
    const known = (Object.keys(names) as TemplateName[]).find((n) => names[n] === wanted)
    return { key, role: null, name: wanted, kind: known && !hidden.has(known) ? 'text' : 'hidden', value: '' }
  })
}

/** The fields a form begins with: those that are stored, or those of the kind. */
export function rowsOf(kind: Kind, item: Item | null, names: Record<TemplateName, string>): Row[] {
  if (!item?.fields) return templates[kind].map((name, i) => templateRow(name, kind, names, i))
  return item.fields.map((f) => ({
    ...{ key: f.id, id: f.id, role: f.role, name: f.name, kind: f.kind, value: f.value ?? '' },
  }))
}

export const storedOf = (item: Item | null, row: Row) => item?.fields?.find((f) => f.id === row.id)

/** A field as text or hidden. What is stored as text stays where it is when it is hidden. */
export function asKind(row: Row, kind: FieldKind, item: Item | null): Row {
  const stored = storedOf(item, row)
  if (stored?.kind !== 'text') return { ...row, kind }
  if (kind === 'hidden') return { ...row, kind, value: row.value === stored.value ? '' : row.value }
  return { ...row, kind, value: row.value || (stored.value ?? '') }
}

/** The rows that go to the server. A new one without a content is not saved, and neither is a text that was emptied. */
export const rowsSent = (rows: readonly Row[], item: Item | null): Row[] =>
  rows.filter((row) => {
    if (row.value !== '' || row.role === 'key') return true
    const stored = storedOf(item, row)
    return stored !== undefined && (row.kind === 'hidden' || stored.kind === 'hidden')
  })

export const sentField = ({ id, name, kind, role, value }: Row): Sent => ({
  ...{ name, kind, role },
  ...(id ? { id } : {}),
  ...(value ? { value } : {}),
})

/** A site as the server keeps it, as far as comparing what is typed with what is stored needs. */
const site = (typed: string) =>
  typed
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/:(80|443)$/, '')

/**
 * Why what is hidden has to be typed again, when it does: it could go somewhere it could not before (readFields on
 * the server). `sites`: null is anywhere.
 */
export function refillFor(
  item: Item | null,
  now: { readonly sites: readonly string[] | null; readonly header: string; readonly prefix: string },
): 'sites' | 'header' | null {
  if (!item) return null
  if (item.kind === 'key' && (item.header !== now.header || item.prefix !== now.prefix)) return 'header'
  const before = item.sites
  // Without a list it may be given one by whoever filled in what is hidden, and the server says when that is not them.
  if (before === null) return now.sites !== null && item.refill ? 'sites' : null
  return now.sites?.every((s) => before.includes(site(s))) ? null : 'sites'
}

/** Whether a page that writes it back might not be caught: it is short, or has more than ASCII. */
export const hardToHide = (value: string) => value !== '' && (value.length < 6 || !/^[\x20-\x7e]*$/.test(value))
