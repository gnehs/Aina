/**
 * What the page of notifications shows (docs/decisions/76): what waits for a person, and what went wrong.
 * Nothing here is stored but what a person said they have seen. actions/notices.ts gathers it.
 */
import type { Role } from './access'
import type { AgentFace } from './avatar'
import type { NodeId, ProjectId, TriggerId } from './ids'

/** The page of an app's details that a press opens. */
export type AppPage = 'versions' | 'errors' | 'dev'

type Rule = {
  /** What the person has to be in the project for it to show: the same as where it is shown otherwise. */
  readonly role: Role
  /** For what leads to an app: which page of its details. */
  readonly page?: AppPage
}

/**
 * Who is shown each kind, and where it leads. Archived and deleted projects show nothing. Which of them
 * waits for one person rather than anyone of a role is decided where it is gathered: a browser is its
 * person's own, and a connection is for whoever is to give it.
 */
export const noticeRules = {
  browser: { role: 'view' },
  publish_asked: { role: 'owner' },
  connection: { role: 'use' },
  site_asked: { role: 'owner' },
  automation_stopped: { role: 'owner' },
  draft: { role: 'owner' },
  automation_failed: { role: 'develop' },
  build_failed: { role: 'develop', page: 'versions' },
  app_error: { role: 'develop', page: 'errors' },
  backend_failed: { role: 'develop', page: 'dev' },
} as const satisfies Record<string, Rule>

type AppNode = { readonly nodeId: NodeId; readonly title: string; readonly icon: string | null }

/** Something that waits for this person. It is gone once it is handled. */
export type WaitingNotice = { readonly projectId: ProjectId } & (
  | {
      /** A request in the person's browser. `nodeId` null: the project shows none in its tree. */
      readonly what: 'browser'
      readonly id: string
      readonly kind: 'approval' | 'help'
      readonly agent: AgentFace
      readonly message: string
      readonly nodeId: string | null
    }
  | ({ readonly what: 'publish_asked' } & AppNode)
  | ({ readonly what: 'connection'; readonly connection: string } & AppNode)
  | {
      /** A site automations want to send to. `names`: those that do. */
      readonly what: 'site_asked'
      readonly site: string
      readonly names: readonly string[]
    }
  | {
      /** Stopped by a rewind or by archiving, until somebody starts them again. */
      readonly what: 'automation_stopped'
      readonly triggers: readonly {
        readonly id: TriggerId
        readonly name: string
        readonly paused: 'archived' | 'rewound'
      }[]
    }
  | { readonly what: 'draft' }
)

/** Something that went wrong, with all the times it did as one. */
export type ErrorNotice = {
  readonly projectId: ProjectId
  /** Which thing it is, the same as long as it is the same thing: what "知道了" is said of. */
  readonly item: string
  readonly count: number
  readonly lastAt: string
} & (
  | { readonly what: 'automation_failed'; readonly triggerId: TriggerId; readonly name: string; readonly said: string }
  | ({ readonly what: 'build_failed'; readonly said: string } & AppNode)
  | ({ readonly what: 'app_error'; readonly said: string } & AppNode)
  /** `failure`: the code the runs have (backend/contract.ts). */
  | ({ readonly what: 'backend_failed'; readonly failure: string; readonly said: string } & AppNode)
)

/**
 * The version an agent waits to see live. Only the newest request counts, and putting that version or a newer
 * one live answers every request before it. Versions come newest first. The app's page, the notifications
 * page and push notifications all ask this.
 */
export const requestIn = <V extends { readonly requested: unknown; readonly published: boolean }>(app: {
  readonly versions: readonly V[]
}): V | undefined => {
  const last = app.versions.find((v) => v.requested || v.published)
  return last?.published ? undefined : last
}
