declare const brand: unique symbol
type Brand<T, B extends string> = T & { readonly [brand]: B }

export type UserId = Brand<string, 'UserId'>
export type AgentId = Brand<string, 'AgentId'>
export type TokenId = Brand<string, 'TokenId'>
/** One of the AI partners behind a connection that has several (docs/decisions/44). */
export type PersonaId = Brand<string, 'PersonaId'>
export type ProjectId = Brand<string, 'ProjectId'>
export type NodeId = Brand<string, 'NodeId'>
export type ChangeId = Brand<string, 'ChangeId'>
export type TaskId = Brand<string, 'TaskId'>
export type RestorePointId = Brand<string, 'RestorePointId'>
export type LoginId = Brand<string, 'LoginId'>
export type LoginLinkId = Brand<string, 'LoginLinkId'>
export type PasskeyId = Brand<string, 'PasskeyId'>
export type InviteId = Brand<string, 'InviteId'>
export type SsoIdentityId = Brand<string, 'SsoIdentityId'>
export type ScimUserId = Brand<string, 'ScimUserId'>
export type ScimGroupId = Brand<string, 'ScimGroupId'>
export type FileId = Brand<string, 'FileId'>
export type UploadId = Brand<string, 'UploadId'>
export type BuildId = Brand<string, 'BuildId'>
export type AddressId = Brand<string, 'AddressId'>
/** One table of a database node. */
export type TableId = Brand<string, 'TableId'>
export type TriggerId = Brand<string, 'TriggerId'>
export type RunId = Brand<string, 'RunId'>
export type SecretId = Brand<string, 'SecretId'>
/** One of a person's own groups of projects in their sidebar (docs/decisions/69). */
export type SectionId = Brand<string, 'SectionId'>
export type ViewLinkId = Brand<string, 'ViewLinkId'>
/** One browser that asked to be told (docs/decisions/72). */
export type PushDeviceId = Brand<string, 'PushDeviceId'>

/** A value of the project clock. Strictly increasing per project, including across rewinds. */
export type Rev = Brand<number, 'Rev'>

export const idPrefix = {
  user: 'usr_',
  agent: 'agt_',
  token: 'tok_',
  persona: 'psn_',
  project: 'prj_',
  node: 'nd_',
  change: 'chg_',
  restorePoint: 'rp_',
  login: 'lgn_',
  loginLink: 'lnk_',
  passkey: 'pk_',
  invite: 'inv_',
  ssoIdentity: 'sso_',
  scimUser: 'scu_',
  scimGroup: 'scg_',
  file: 'fl_',
  upload: 'up_',
  appFolder: 'afd_',
  build: 'bld_',
  address: 'adr_',
  table: 'tbl_',
  trigger: 'trg_',
  run: 'run_',
  secret: 'sec_',
  section: 'sct_',
  viewLink: 'vln_',
  pushDevice: 'psh_',
} as const

const crockford = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** The last id's time and random digits (base32 values), so ids made in one millisecond keep their order. */
let last = { time: -1, random: [] as number[] }

/**
 * Monotonic ULID: 48-bit millisecond time + 80 random bits, Crockford base32. Within one millisecond
 * (or if the clock steps back) the next id is the previous one plus one, so in this process an id made
 * later always sorts after one made earlier. Lists that break time ties by id rely on that.
 */
export function ulid(now: number = Date.now()): string {
  if (now > last.time) {
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    last = { time: now, random: Array.from(bytes, (b) => b % 32) }
  } else {
    const random = [...last.random]
    let i = random.length - 1
    while (i >= 0 && random[i] === 31) random[i--] = 0
    if (i < 0) return ulid(last.time + 1)
    random[i] = (random[i] ?? 0) + 1
    last = { time: last.time, random }
  }
  let time = ''
  let t = last.time
  for (let i = 0; i < 10; i++) {
    time = crockford.charAt(t % 32) + time
    t = Math.floor(t / 32)
  }
  return time + last.random.map((d) => crockford.charAt(d)).join('')
}

export const newId = {
  user: () => `${idPrefix.user}${ulid()}` as UserId,
  agent: () => `${idPrefix.agent}${ulid()}` as AgentId,
  token: () => `${idPrefix.token}${ulid()}` as TokenId,
  persona: () => `${idPrefix.persona}${ulid()}` as PersonaId,
  project: () => `${idPrefix.project}${ulid()}` as ProjectId,
  node: () => `${idPrefix.node}${ulid()}` as NodeId,
  change: () => `${idPrefix.change}${ulid()}` as ChangeId,
  restorePoint: () => `${idPrefix.restorePoint}${ulid()}` as RestorePointId,
  login: () => `${idPrefix.login}${ulid()}` as LoginId,
  loginLink: () => `${idPrefix.loginLink}${ulid()}` as LoginLinkId,
  passkey: () => `${idPrefix.passkey}${ulid()}` as PasskeyId,
  invite: () => `${idPrefix.invite}${ulid()}` as InviteId,
  ssoIdentity: () => `${idPrefix.ssoIdentity}${ulid()}` as SsoIdentityId,
  scimUser: () => `${idPrefix.scimUser}${ulid()}` as ScimUserId,
  scimGroup: () => `${idPrefix.scimGroup}${ulid()}` as ScimGroupId,
  file: () => `${idPrefix.file}${ulid()}` as FileId,
  upload: () => `${idPrefix.upload}${ulid()}` as UploadId,
  appFolder: () => `${idPrefix.appFolder}${ulid()}`,
  build: () => `${idPrefix.build}${ulid()}` as BuildId,
  address: () => `${idPrefix.address}${ulid()}` as AddressId,
  table: () => `${idPrefix.table}${ulid()}` as TableId,
  trigger: () => `${idPrefix.trigger}${ulid()}` as TriggerId,
  run: () => `${idPrefix.run}${ulid()}` as RunId,
  secret: () => `${idPrefix.secret}${ulid()}` as SecretId,
  section: () => `${idPrefix.section}${ulid()}` as SectionId,
  viewLink: () => `${idPrefix.viewLink}${ulid()}` as ViewLinkId,
  pushDevice: () => `${idPrefix.pushDevice}${ulid()}` as PushDeviceId,
}

/** The only place a plain number becomes a Rev outside schema parsing: values read back from the clock. */
export function asRev(n: number): Rev {
  return n as Rev
}
