import type { Role } from './access'
import type { AppScope } from './apps'
import type { AgentId, LoginId, ProjectId, TokenId, UserId } from './ids'

/**
 * Who is acting. Every variant that is not a human names the human whose role is its ceiling.
 * An app is not an actor: a person acting through an app is that person, with `via: { kind: 'app' }`.
 */
export type Actor =
  | {
      readonly kind: 'human'
      readonly userId: UserId
      /** The login (cookie) this request came with: what logout ends and the device list marks as current. */
      readonly loginId: LoginId
    }
  | {
      readonly kind: 'agent'
      readonly agentId: AgentId
      readonly owner: UserId
      readonly tokenId: TokenId
      /** The only projects this token opens, on top of everything else decide() asks. */
      readonly tokenProjects: 'all' | ReadonlySet<ProjectId>
      readonly canCreateProjects: boolean
    }
  | {
      readonly kind: 'automation'
      readonly source: 'cron' | 'webhook' | 'import'
      readonly authorizedBy: UserId
      readonly project: ProjectId
      readonly ceiling: Role
    }

/**
 * An actor without the login or token it used this time: what the access policy looks at, and what
 * can be written down to ask later whether they still have access. Every Actor is one.
 */
export type Party =
  | { readonly kind: 'human'; readonly userId: UserId }
  | {
      readonly kind: 'agent'
      readonly agentId: AgentId
      readonly owner: UserId
      readonly tokenProjects: 'all' | ReadonlySet<ProjectId>
    }
  | Extract<Actor, { kind: 'automation' }>

/** The surface a call came through. Recorded on every change, orthogonal to the actor. */
export type Via =
  | { readonly kind: 'web' }
  | { readonly kind: 'mcp' }
  | { readonly kind: 'git' }
  | { readonly kind: 'app'; readonly appId: string }
  | { readonly kind: 'cron' }
  | { readonly kind: 'webhook' }
  | { readonly kind: 'import' }
  | { readonly kind: 'system' }

/**
 * What came of an app's session since its request began. `ended`: the login or tab it came with is no longer
 * good, or whoever waits for it is gone. `held`: a person took over the agent's tab, or paused it, so nothing
 * may be changed in its name for now.
 */
export type Stop = 'ended' | 'held'

declare const sessionBrand: unique symbol

/**
 * Proof that authentication happened. The brand stops accidental construction at compile time; the
 * registry below stops a cast (`{ actor, via } as Session`) at run time, the same way gate/ registers
 * every Handle it mints.
 */
export type Session = {
  readonly [sessionBrand]: true
  readonly actor: Actor
  readonly via: Via
  /** Set exactly when `via` is an app: what that app may touch, on top of what the person may. */
  readonly app: AppScope | null
  /** Asked by gate/ with every open, so also once more after a write was prepared, which can take a while. */
  readonly stopped: () => Stop | null
}

const minted = new WeakSet<object>()

/** The Session constructor. Reserved for auth/ (layers.ts), which calls it only after checking a credential. */
export function mintSession(
  actor: Actor,
  via: Via,
  app: AppScope | null = null,
  stopped: () => Stop | null = () => null,
): Session {
  if ((via.kind === 'app') !== (app !== null)) throw new Error('mintSession: an app session needs its scope')
  const session = Object.freeze({ actor, via, app, stopped }) as Session
  minted.add(session)
  return session
}

export const isSession = (session: Session): boolean => minted.has(session)
/** Throws unless `session` came from mintSession. Gate.open, gate.readable and invoke call it. */
export function assertSession(session: Session): void {
  if (!isSession(session)) throw new Error('not a Session minted by auth/')
}

/**
 * The credential a link or an upload was made with, in a form that can be stored: which login or token,
 * never its secret. auth/grantee.ts turns it back into a Session, or into nothing once that login has
 * ended or that token no longer works.
 */
export type Grantee =
  | { readonly kind: 'login'; readonly userId: UserId; readonly loginId: LoginId; readonly via: 'web' | 'mcp' }
  | { readonly kind: 'token'; readonly tokenId: TokenId; readonly via: 'web' | 'mcp' }

/** null for automations and other surfaces, which make no links and no uploads. */
export function granteeOf({ actor, via }: Pick<Session, 'actor' | 'via'>): Grantee | null {
  if (via.kind !== 'web' && via.kind !== 'mcp') return null
  switch (actor.kind) {
    case 'human':
      return { kind: 'login', userId: actor.userId, loginId: actor.loginId, via: via.kind }
    case 'agent':
      return { kind: 'token', tokenId: actor.tokenId, via: via.kind }
    case 'automation':
      return null
  }
}

/** The human whose role bounds this actor. */
export function principalOf(actor: Party): UserId {
  switch (actor.kind) {
    case 'human':
      return actor.userId
    case 'agent':
      return actor.owner
    case 'automation':
      return actor.authorizedBy
  }
}

export function actorKey(actor: Party): string {
  switch (actor.kind) {
    case 'human':
      return `user:${actor.userId}`
    case 'agent':
      return `agent:${actor.agentId}`
    case 'automation':
      return `automation:${actor.source}:${actor.authorizedBy}`
  }
}

/** Frozen copy of who acted, written into the log so later renames don't rewrite history. */
export type ActorSnapshot =
  | { readonly kind: 'human'; readonly userId: string; readonly name: string }
  | {
      readonly kind: 'agent'
      readonly agentId: string
      readonly name: string
      /** Where it said it runs. Absent when it never said. */
      readonly system?: string
      /**
       * Which of the AI partners behind this connection it was, by its own word. It says whom to show
       * and nothing else: what may be done is the connection's (docs/decisions/44).
       */
      readonly persona?: { readonly id: string; readonly name: string }
      readonly onBehalfOf: { readonly userId: string; readonly name: string }
    }
  | { readonly kind: 'automation'; readonly source: string; readonly authorizedBy: string }

type AgentSnapshot = Extract<ActorSnapshot, { kind: 'agent' }>

/** One word for who did something, where there is room for no more. */
export function actorShortName(a: ActorSnapshot): string {
  if (a.kind === 'automation') return a.source
  return a.kind === 'agent' ? shownAgent(a).name : a.name
}

/**
 * Whom a person is shown for what an agent did: the persona when it named one, and then the connection is
 * where it runs if the connection never said.
 */
export function shownAgent(a: Pick<AgentSnapshot, 'agentId' | 'name' | 'system' | 'persona'>) {
  return a.persona
    ? { id: a.persona.id, name: a.persona.name, system: a.system ?? a.name }
    : { id: a.agentId, name: a.name, system: a.system ?? null }
}
