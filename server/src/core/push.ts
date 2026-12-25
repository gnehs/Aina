/**
 * What happened that somebody may want to hear of while away (docs/decisions/72). Whoever it happens to says
 * only that: who is told, in which words and where a press leads is decided in actions/push.ts.
 */
import type { NodeId, ProjectId, TriggerId, UserId } from './ids'

/** What a person turns on and off. */
export const pushKinds = ['approval', 'help', 'app_live', 'automation'] as const
export type PushKind = (typeof pushKinds)[number]

export type PushFact = {
  readonly userId: UserId
  readonly projectId: ProjectId
  /** Which thing it is. Said again while it still waits to be sent, it is not sent twice. */
  readonly id: string
  /** Whether it still waits. Asked when it is about to be sent, after the person's access was checked. */
  holds(): boolean
  /** It is on one of their devices. */
  arrived?(): void
} & (
  | {
      /** A request in the person's browser. `nodeId` null: the project shows none in its tree. */
      readonly what: 'browser_ask'
      readonly nodeId: string | null
      readonly tab: string
      readonly expiresAt: number
    }
  | { readonly what: 'help'; readonly nodeId: string | null; readonly agentId: string }
  | { readonly what: 'publish_asked'; readonly nodeId: NodeId; readonly number: number }
  | {
      readonly what: 'app_live'
      readonly nodeId: NodeId
      /** The version that went live before this one was not seen either. */
      readonly another: boolean
    }
  | { readonly what: 'site_asked' | 'automation_failed'; readonly triggerId: TriggerId }
)

export type Tell = (fact: PushFact) => void
