import type { AgentAccess, GrantRole } from './access'
import type { ActorSnapshot, Via } from './actor'
import type { AccessLevel } from './apps'
import type { BuiltInTool } from './built-in-tools'
import type { ChangeId, NodeId } from './ids'
import type { ProjectLifecycle } from './lifecycle'
import type { Line } from './saying'
import type { SecretKind } from './secret-fields'
import type { Row } from './table'

/** One tracked row as it was before and after a change. null before = inserted, null after = deleted. */
export type RowChange = {
  readonly table: string
  readonly key: string
  readonly node: string | null
  readonly before: Row | null
  readonly after: Row | null
}

/**
 * The record of one write transaction (kind 'content') or one platform event such as a rewind or a
 * lifecycle change (kind 'event'). Written to an outbox in the same transaction as the change itself,
 * then moved into log.db, where `id` is the primary key, so moving twice never duplicates it.
 */
export type ChangeRecord = {
  readonly id: ChangeId
  readonly kind: 'content' | 'event'
  /** The clock value the content change was stamped with. Events from aina.db carry 0. */
  readonly rev: number
  readonly at: string
  readonly actor: ActorSnapshot
  readonly actorKey: string
  readonly via: Via
  readonly action: string
  readonly reason: string | null
  /** True when the reason is the agent's own words; the UI must label it as such. */
  readonly reasonIsClaim: boolean
  readonly model: string | null
  readonly taskId: string | null
  readonly undoes: readonly ChangeId[]
  readonly detail: ChangeDetail | null
  readonly rows: readonly RowChange[]
}

/** Addresses an app may reach from now on, or no longer. `deleted`: nobody chose it, the app was deleted. */
export type AppReachChange = {
  readonly change: 'app_reach'
  readonly node: string
  readonly title: string
  readonly opened: readonly string[]
  readonly closed: readonly string[]
  readonly how: 'chosen' | 'deleted'
}

/** No longer written, and so is the next one: `app_reach` is. Kept so that history still reads. */
export type AppSitesChange = {
  readonly change: 'app_sites'
  readonly node: string
  readonly title: string
  readonly agreed: readonly string[]
  readonly withdrawn: readonly string[]
  readonly how: 'chosen' | 'deleted'
}

/** A service an app's server side connects to: its aina.json's name for it, and `host[:port]`. */
export type NamedConnection = { readonly name: string; readonly host: string }
/** The same for the services aina calls for an app. */
export type AppConnectionsChange = {
  readonly change: 'app_connections'
  readonly node: string
  readonly title: string
  readonly agreed: readonly NamedConnection[]
  readonly withdrawn: readonly NamedConnection[]
  readonly how: 'chosen' | 'deleted'
}

/**
 * Who may open an app. `renewed`: the same people, through a new link. `deleted`: nobody chose it, the app
 * was deleted. The link itself is not here.
 */
export type AppAccessChange = {
  readonly change: 'app_access'
  readonly node: string
  readonly title: string
  readonly from: AccessLevel
  readonly to: AccessLevel
  readonly how: 'chosen' | 'renewed' | 'deleted'
}

/**
 * What a change says beyond its rows: every platform event, and content changes that carried more than
 * the writer could see. `change` names the kind; detailAudience says who may read each one.
 */
export type ChangeDetail =
  | { readonly change: 'created'; readonly name: string; readonly lifecycle: ProjectLifecycle }
  | { readonly change: 'lifecycle'; readonly from: ProjectLifecycle; readonly to: ProjectLifecycle }
  | { readonly change: 'renamed'; readonly from: string; readonly to: string }
  | { readonly change: 'icon'; readonly from: string | null; readonly to: string | null }
  | { readonly change: 'rewound'; readonly to: string; readonly toClock: number; readonly before: string }
  /** One node's content put back as a restore point has it. The point may be gone by the time this is read. */
  | {
      readonly change: 'restored'
      readonly from: string
      readonly at: string
      readonly name: string | null
      readonly title: string
    }
  | { readonly change: 'member_set'; readonly userId: string; readonly name: string; readonly role: GrantRole }
  | { readonly change: 'member_removed'; readonly userId: string; readonly name: string }
  | { readonly change: 'member_left'; readonly userId: string }
  | { readonly change: 'owner_transferred'; readonly from: string; readonly to: string; readonly name: string }
  /** What the person lets agents do here: their own agents, or, for the owner, every agent. */
  | { readonly change: 'agent_access'; readonly access: AgentAccess; readonly everyone: boolean }
  | { readonly change: 'member_agents'; readonly allowed: boolean }
  /** Whether AI agents may use the project's terminal or browser. */
  | { readonly change: 'agent_tool'; readonly tool: BuiltInTool; readonly allowed: boolean }
  /** Whether what the owner's agents push goes live by itself. */
  | { readonly change: 'apps_auto_publish'; readonly on: boolean }
  /** A view link, by what it shows: a page (its title then), or the whole project with or without its files. */
  | {
      readonly change: 'link_opened'
      readonly node: string | null
      readonly title: string | null
      readonly library: boolean
    }
  | {
      readonly change: 'link_closed'
      readonly node: string | null
      readonly title: string | null
      /** 'deleted': nobody closed it, the page went into the trash. */
      readonly how: 'chosen' | 'deleted'
    }
  /** A content change by an agent that also took this many nodes it could not see out of people's sight. */
  | { readonly change: 'hidden_along'; readonly nodes: number }
  /**
   * A sheet write: its row and column changes in words, and the A1 addresses of the cells it changed
   * (the rows' stable ids cannot tell a reader where they were). All of it is about the one sheet.
   */
  | {
      readonly change: 'sheet'
      readonly structure: readonly Line[]
      readonly cells: readonly string[]
      readonly cellCount: number
    }
  /** A node made from a file of the library. `amount` counts its cells, rows or blocks. */
  | {
      readonly change: 'imported'
      readonly fileId: string
      readonly version: number
      readonly name: string
      readonly kind: 'sheet' | 'database' | 'doc'
      readonly amount: number
    }
  /** A write to one table of a database. */
  | ({ readonly change: 'database' } & TableChange)
  /** A write that made, renamed, moved or deleted tables, which `structure` says, or wrote to several of them. */
  | {
      readonly change: 'database_tables'
      readonly structure: readonly Line[]
      readonly tables: readonly TableChange[]
      readonly tableCount: number
    }
  /**
   * A git push: how many commits, and the first line of the last one's message. `seeded`: Aina's own template,
   * put in when somebody looked.
   */
  | {
      readonly change: 'app_pushed'
      readonly commits: number
      readonly message: string
      readonly seeded?: boolean
    }
  /** Which version of a web page is live now, and which was. null: none. `opened`: the addresses it is the first to reach. */
  | {
      readonly change: 'app_published'
      readonly number: number | null
      readonly before: number | null
      readonly opened?: readonly string[]
      /** The restore point of the project as it was before. Not told to anybody who reads the history. */
      readonly point?: string
    }
  | AppReachChange
  | AppAccessChange
  | AppSitesChange
  | AppConnectionsChange
  /** A command that ended. `code`: null when it did not end by itself; `why` is why (terminal/protocol.ts). */
  | {
      readonly change: 'terminal_command'
      readonly text: string
      readonly code: number | null
      readonly why: string
      readonly seconds: number
    }
  /** A person's own shell. What they typed is not kept. */
  | { readonly change: 'terminal_shell'; readonly open: boolean; readonly seconds: number | null }
  | { readonly change: 'terminal_paused'; readonly agentId: string; readonly name: string; readonly paused: boolean }
  /** A site or an address that commands may now reach, or no longer. */
  | { readonly change: 'terminal_reach'; readonly what: string; readonly allowed: boolean }
  /** A schedule or a webhook. 'address': its address or its signature was replaced. */
  | {
      readonly change: 'trigger'
      readonly name: string
      /** The app it runs. An agent that cannot see the app is not told of the trigger either. */
      readonly app?: NodeId
      readonly did: 'created' | 'changed' | 'deleted' | 'paused' | 'resumed' | 'address'
    }
  | { readonly change: 'automation_paused'; readonly paused: boolean }
  /** A site that the project's automations may now send to, or no longer. */
  | { readonly change: 'automation_site'; readonly site: string; readonly allowed: boolean }
  /** No longer written: from when a trigger could wake an agent. Kept so that history still reads. */
  | { readonly change: 'wake_consent'; readonly name: string; readonly agent: string; readonly allowed: boolean }
  /** An item of a project's password manager, by its name. Without a `kind` it is a key: once there was nothing else. */
  | {
      readonly change: 'secret'
      readonly kind?: SecretKind
      readonly name: string
      readonly did: 'created' | 'changed' | 'deleted'
    }

/** What a write did to the columns of a table, and its first rows and cells in words. The counts are of all. */
export type TableChange = {
  /** Its name then. Not there for what was written before a database had several. */
  readonly table?: string
  readonly structure: readonly Line[]
  readonly cells: readonly DatabaseCellChange[]
  readonly cellCount: number
  readonly added: readonly Line[]
  readonly addedCount: number
  readonly removed: readonly Line[]
  readonly removedCount: number
}

/** One database cell, by its row's first column and its own column's name; '' means empty. */
export type DatabaseCellChange = {
  readonly row: Line
  readonly column: string
  readonly before: Line
  readonly after: Line
}

/**
 * Who reads each kind of detail in the history. 'everyone': anyone who may read the history. 'developers':
 * whoever may develop in the project, agents too; for others the event is left out whole.
 * 'developing_people': the same without the agents, for what an agent is not to know about its own bounds
 * and other people. 'people': agents and automations never get it, and an event carrying it is left out of their history whole,
 * actor included. Agents cannot list who is in a project, so nothing about members or other agents
 * reaches them here either. A new kind of detail does not compile until it is listed.
 */
export type Audience = 'everyone' | 'developers' | 'developing_people' | 'people'
export const detailAudience: { readonly [K in ChangeDetail['change']]: Audience } = {
  created: 'everyone',
  lifecycle: 'everyone',
  renamed: 'everyone',
  icon: 'everyone',
  rewound: 'everyone',
  restored: 'everyone',
  member_set: 'people',
  member_removed: 'people',
  member_left: 'people',
  owner_transferred: 'people',
  agent_access: 'people',
  member_agents: 'people',
  agent_tool: 'people',
  apps_auto_publish: 'people',
  link_opened: 'people',
  link_closed: 'people',
  hidden_along: 'people',
  sheet: 'everyone',
  imported: 'everyone',
  database: 'everyone',
  database_tables: 'everyone',
  app_pushed: 'everyone',
  app_published: 'everyone',
  // An agent may not know the title, nor who else looks at the project.
  app_access: 'people',
  app_reach: 'people',
  app_sites: 'people',
  app_connections: 'people',
  terminal_command: 'developers',
  terminal_shell: 'developing_people',
  terminal_paused: 'developing_people',
  terminal_reach: 'developing_people',
  trigger: 'developers',
  automation_paused: 'developers',
  automation_site: 'developers',
  wake_consent: 'developing_people',
  secret: 'everyone',
}

/** What a person looks for beside the edits: what a project has been called and shown with. */
export const projectFaceChanges = ['renamed', 'icon'] as const satisfies readonly ChangeDetail['change'][]

/** What a person looks for beside the edits: how apps go live, whom one is open to, and what it may reach. */
export const appReachChanges = [
  'apps_auto_publish',
  'app_access',
  'app_reach',
  'app_sites',
  'app_connections',
] as const satisfies readonly ChangeDetail['change'][]

const isKnown = (change: unknown): change is ChangeDetail['change'] =>
  typeof change === 'string' && Object.hasOwn(detailAudience, change)

/**
 * A stored detail, read back. Events written before details named their kind (creation, lifecycle,
 * rewind) are recognised by shape. Anything else is null, which only people see.
 */
export function readDetail(raw: unknown): ChangeDetail | null {
  if (typeof raw !== 'object' || raw === null) return null
  const d = raw as Record<string, unknown>
  if (isKnown(d.change)) return raw as ChangeDetail
  if ('toClock' in d) return { ...(raw as object), change: 'rewound' } as ChangeDetail
  if ('lifecycle' in d && 'name' in d) return { ...(raw as object), change: 'created' } as ChangeDetail
  if ('from' in d && 'to' in d) return { ...(raw as object), change: 'lifecycle' } as ChangeDetail
  return null
}
