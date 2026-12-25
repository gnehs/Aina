/**
 * What is sealed in an item of the password manager: its fields. They are opened here and nowhere else, and what
 * people send to change them is checked here against what is there.
 */
import { randomBytes } from 'node:crypto'
import { fail } from '../core/errors'
import type { SecretId } from '../core/ids'
import {
  type FieldKind,
  type FieldRole,
  secretLimits as limits,
  type SecretField,
  type SecretKind,
} from '../core/secret-fields'
import { text } from '../core/text'
import type { SecretRow } from '../store/secrets'
import type { Vault } from '../store/vault'

export type FieldInput = {
  /** One that is there already. */
  readonly id?: string | undefined
  readonly name: string
  readonly kind: FieldKind
  readonly role?: FieldRole | null | undefined
  /** Left out, or empty for a hidden one: what is there stays. */
  readonly value?: string | undefined
}

const wrong = (path: string, message: string) => fail.invalid([{ path, message }])
const rolesOf: Readonly<Record<SecretKind, readonly FieldRole[]>> = {
  login: ['username', 'password'],
  identity: [],
  custom: [],
  key: ['key'],
}

export function createContents(vault: Vault) {
  const place = (id: SecretId) => `item:${id}`

  /** As they were sealed before items had fields. A migration has no master key, so they stay that way until saved. */
  function openOld({ id, kind, sealed }: SecretRow): readonly SecretField[] | null {
    const { fieldNames } = text.secrets
    const said = (role: FieldRole, fieldKind: FieldKind, value: string): SecretField => ({
      ...{ id: role, name: fieldNames[role], kind: fieldKind, role, value },
    })
    if (kind === 'key') {
      const value = vault.open(`secret:${id}`, sealed)
      return value === null ? null : [said('key', 'hidden', value)]
    }
    const both = kind === 'login' ? vault.open(`login:${id}`, sealed) : null
    if (both === null) return null
    const [username, password] = JSON.parse(both) as [string, string]
    return [said('username', 'text', username), said('password', 'hidden', password)]
  }

  return {
    seal: (id: SecretId, fields: readonly SecretField[]): string => vault.seal(place(id), JSON.stringify(fields)),
    /** null when the master key no longer opens it. */
    open(row: SecretRow): readonly SecretField[] | null {
      const sealed = vault.open(place(row.id), row.sealed)
      return sealed === null ? openOld(row) : (JSON.parse(sealed) as SecretField[])
    },
  }
}

/**
 * The fields as they are to be. `mayKeep`: what is hidden may stay without being typed again. It may not when it could
 * then go somewhere it could not before, and never becomes text: either would let someone read what they did not fill in.
 */
export function readFields(
  kind: SecretKind,
  input: readonly FieldInput[],
  before: readonly SecretField[],
  mayKeep: boolean,
): { readonly fields: readonly SecretField[]; readonly kept: boolean } {
  const { problems } = text.secrets
  const fields: SecretField[] = []
  let kept = false
  input.forEach((f, i) => {
    const at = (what: string) => `fields.${i}.${what}`
    const name = f.name.trim()
    if (!name || /\p{Cc}/u.test(name)) wrong(at('name'), problems.fieldName)
    const old = before.find((b) => b.id === f.id && !fields.some((x) => x.id === b.id))
    const role = old ? old.role : (f.role ?? null)
    if (role && (!rolesOf[kind].includes(role) || fields.some((x) => x.role === role))) wrong(at('role'), problems.role)
    if (role === 'key' && f.kind !== 'hidden') wrong(at('kind'), problems.role)
    const typed = role === 'key' || f.kind === 'text' ? f.value?.trim() : f.value
    let value = typed
    if (!typed) {
      const stays = f.kind === 'hidden' || f.value === undefined || old?.kind === 'hidden'
      if (!stays || (!old && f.id === undefined && role !== 'key')) return
      if (old?.kind === 'text') value = old.value
      else if (old && f.kind === 'hidden' && mayKeep) {
        value = old.value
        kept = true
      } else wrong(at('value'), old || f.id !== undefined ? problems.valueAgain : problems.key)
    }
    if (!value) return
    if (role === 'key' && (value.length < limits.minKeyChars || !/^[\x20-\x7e]+$/.test(value))) {
      wrong(at('value'), problems.key)
    }
    // A line's end would let what is written into a form's part begin another.
    if (/\p{Cc}/u.test(value)) wrong(at('value'), problems.oneLine)
    if (value.length > (role === 'key' ? limits.maxKeyChars : limits.valueChars)) {
      wrong(at('value'), problems.tooLong(limits.valueChars))
    }
    if (fields.some((x) => x.name === name)) wrong(at('name'), problems.fieldTaken(name))
    fields.push({ id: old?.id ?? randomBytes(6).toString('hex'), name, kind: f.kind, role, value })
  })
  if (!fields.length) wrong('fields', problems.noField)
  if (kind === 'key' && !fields.some((f) => f.role === 'key')) wrong('fields', problems.key)
  return { fields, kept }
}
