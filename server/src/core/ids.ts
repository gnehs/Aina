declare const brand: unique symbol
type Brand<T, B extends string> = T & { readonly [brand]: B }

export type UserId = Brand<string, 'UserId'>
export type AgentId = Brand<string, 'AgentId'>
export type TokenId = Brand<string, 'TokenId'>
export type ProjectId = Brand<string, 'ProjectId'>
export type NodeId = Brand<string, 'NodeId'>
export type ChangeId = Brand<string, 'ChangeId'>
export type TaskId = Brand<string, 'TaskId'>
export type RestorePointId = Brand<string, 'RestorePointId'>
export type LoginId = Brand<string, 'LoginId'>
export type LoginLinkId = Brand<string, 'LoginLinkId'>
export type PasskeyId = Brand<string, 'PasskeyId'>
export type InviteId = Brand<string, 'InviteId'>

/** A value of the project clock. Strictly increasing per project, including across rewinds. */
export type Rev = Brand<number, 'Rev'>

export const idPrefix = {
  user: 'usr_',
  agent: 'agt_',
  token: 'tok_',
  project: 'prj_',
  node: 'nd_',
  change: 'chg_',
  restorePoint: 'rp_',
  login: 'lgn_',
  loginLink: 'lnk_',
  passkey: 'pk_',
  invite: 'inv_',
} as const

const crockford = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** ULID: 48-bit millisecond time + 80 random bits, Crockford base32. Sortable by creation time. */
export function ulid(now: number = Date.now()): string {
  let time = ''
  let t = now
  for (let i = 0; i < 10; i++) {
    time = crockford.charAt(t % 32) + time
    t = Math.floor(t / 32)
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  let random = ''
  for (const b of bytes) random += crockford.charAt(b % 32)
  return time + random
}

export const newId = {
  user: () => `${idPrefix.user}${ulid()}` as UserId,
  agent: () => `${idPrefix.agent}${ulid()}` as AgentId,
  token: () => `${idPrefix.token}${ulid()}` as TokenId,
  project: () => `${idPrefix.project}${ulid()}` as ProjectId,
  node: () => `${idPrefix.node}${ulid()}` as NodeId,
  change: () => `${idPrefix.change}${ulid()}` as ChangeId,
  restorePoint: () => `${idPrefix.restorePoint}${ulid()}` as RestorePointId,
  login: () => `${idPrefix.login}${ulid()}` as LoginId,
  loginLink: () => `${idPrefix.loginLink}${ulid()}` as LoginLinkId,
  passkey: () => `${idPrefix.passkey}${ulid()}` as PasskeyId,
  invite: () => `${idPrefix.invite}${ulid()}` as InviteId,
}

/** The only place a plain number becomes a Rev outside schema parsing: values read back from the clock. */
export function asRev(n: number): Rev {
  return n as Rev
}
