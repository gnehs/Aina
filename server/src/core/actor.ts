import type { Role } from './access'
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
      /** Token-level project restriction, intersected with grants by decide(). */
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

/** The surface a call came through. Recorded on every change, orthogonal to the actor. */
export type Via =
  | { readonly kind: 'web' }
  | { readonly kind: 'mcp' }
  | { readonly kind: 'app'; readonly appId: string }
  | { readonly kind: 'cron' }
  | { readonly kind: 'webhook' }
  | { readonly kind: 'import' }
  | { readonly kind: 'system' }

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
}

const minted = new WeakSet<object>()

/** The Session constructor. Reserved for auth/ (layers.ts), which calls it only after checking a credential. */
export function mintSession(actor: Actor, via: Via): Session {
  const session = Object.freeze({ actor, via }) as Session
  minted.add(session)
  return session
}

/** Throws unless `session` came from mintSession. Gate.open, gate.readable and invoke call it. */
export function assertSession(session: Session): void {
  if (!minted.has(session)) throw new Error('not a Session minted by auth/')
}

/** The human whose role bounds this actor. */
export function principalOf(actor: Actor): UserId {
  switch (actor.kind) {
    case 'human':
      return actor.userId
    case 'agent':
      return actor.owner
    case 'automation':
      return actor.authorizedBy
  }
}

export function actorKey(actor: Actor): string {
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
      readonly onBehalfOf: { readonly userId: string; readonly name: string }
    }
  | { readonly kind: 'automation'; readonly source: string; readonly authorizedBy: string }
