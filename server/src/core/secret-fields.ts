/** What the password manager keeps in one item, and what about it is the same everywhere (docs/decisions/65). */

/** It says which picture an item has and which fields it begins with. Only a `key` is more: it goes in a header. */
export const secretKinds = ['login', 'identity', 'custom', 'key'] as const
export type SecretKind = (typeof secretKinds)[number]

/** `text` is read by people and agents. `hidden` is read by nobody: it is replaced, sent or filled in. */
export const fieldKinds = ['text', 'hidden'] as const
export type FieldKind = (typeof fieldKinds)[number]

/** What a field is for, whatever people call it: an app asks for `username`, and a `key` has the one it sends. */
export const fieldRoles = ['username', 'password', 'key'] as const
export type FieldRole = (typeof fieldRoles)[number]

export type FieldId = string
export type SecretField = {
  readonly id: FieldId
  readonly name: string
  readonly kind: FieldKind
  readonly role: FieldRole | null
  readonly value: string
}

/** What an app's connection asks for when its aina.json does not say. */
export const defaultLoginFields: readonly string[] = ['username', 'password']

/** By what it is for before what it is called: a login whose password was renamed still has a `password`. */
export const fieldNamed = <F extends Pick<SecretField, 'name' | 'role'>>(
  fields: readonly F[],
  name: string,
): F | undefined =>
  (name === 'key' ? undefined : fields.find((f) => f.role === name)) ?? fields.find((f) => f.name === name)

export const secretLimits = {
  perOwner: 100,
  /** How many projects one new item is put in at once. */
  projects: 100,
  fields: 30,
  fieldNameChars: 64,
  valueChars: 1_000,
  sites: 20,
  minKeyChars: 8,
  maxKeyChars: 8_000,
  /** What one connection of an app may ask for. */
  connectionFields: 10,
} as const
