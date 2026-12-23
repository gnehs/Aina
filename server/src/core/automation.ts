import type { AgentId, SecretId, UserId } from './ids'

export const callMethods = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
export type CallMethod = (typeof callMethods)[number]

/** What a trigger does. Stored as JSON with its `kind`, so another kind needs no change of structure. */
export type TriggerAction = {
  readonly kind: 'call'
  readonly method: CallMethod
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: string | null
  /** Sends what a webhook received instead of `body`. */
  readonly forward: boolean
  readonly secretId: SecretId | null
}

export type TriggerSource = 'cron' | 'webhook'
/** Who or what paused a trigger. Only people start one again that anything but an agent paused. */
export type PausedBy = 'person' | 'agent' | 'archived' | 'rewound'

/** Who did something with a trigger, by the name they had then. */
export type By =
  | { readonly kind: 'person'; readonly userId: UserId; readonly name: string }
  | { readonly kind: 'agent'; readonly agentId: AgentId; readonly name: string; readonly owner: UserId }

export type RunSource = 'cron' | 'webhook' | 'manual' | 'replay'
export type RunState = 'waiting' | 'sending' | 'done' | 'failed' | 'skipped' | 'cancelled'

/** Why a trigger would not run now. */
export type Standing =
  | 'paused'
  | 'project_paused'
  /** Whoever answers for it was disabled or may no longer develop here. */
  | 'person_gone'
  /** The project's owner has not let automations send to this site. */
  | 'needs_site'
  | 'secret_gone'
  | 'secret_unreadable'
  | 'secret_site'
  | 'signature_unreadable'

/** Why a request to the outside did not get through. */
export type SendProblem =
  | 'bad_url'
  /** This machine, Aina itself or an address no list can open. */
  | 'address_never'
  /** One of Aina's own addresses cannot be read, so nothing could be kept away from it. */
  | 'aina_unknown'
  | 'address_not_opened'
  | 'address_unknown'
  | 'unreachable'
  | 'certificate'
  | 'timeout'
  | 'broken'
  /** It answered with another address, where this may not be sent. */
  | 'redirect_refused'
  | 'too_many_redirects'
  | 'needs_https'

export type RunProblem =
  | Standing
  | SendProblem
  /** No longer written: from when a trigger could wake an agent. Runs of a trigger that calls now may carry them. */
  | 'needs_consent'
  | 'consent_refused'
  | 'agent_gone'
  | 'agent_no_address'
  /** It answered, but not with success. `status` says what. */
  | 'refused'
  /** The one before had not ended. */
  | 'still_running'
  /** The server stopped while it was being sent, and sending it twice could do harm. */
  | 'interrupted'
  /** Whatever was waiting ends when its trigger, its project or everything is paused. */
  | 'stopped'
