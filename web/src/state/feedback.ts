import { toast } from '@ui-sdk/react/toast'
import { shownAgent } from '../../../server/src/core/actor'
import { failureOf } from '../api/failure'
import type { ActorSnapshot } from '../domain'
import { text } from '../text'

export { failureOf }

export function actorName(actor: ActorSnapshot): string {
  switch (actor.kind) {
    case 'human':
      return actor.name
    case 'agent': {
      const { name, system } = shownAgent(actor)
      return text.actor.agentFor(text.agents.label(name, system), actor.onBehalfOf.name)
    }
    case 'automation':
      return text.actor.automation(actor.source)
  }
}

/**
 * Tells the person why a call failed. Conflicts are explained by the caller, which knows who wrote
 * last; no access and no such thing are one answer on purpose, so the text never tells them apart.
 */
export function reportFailure(error: unknown, retry?: () => void) {
  const f = failureOf(error)
  const action = retry ? { label: text.toast.retry, onAction: () => retry() } : undefined
  switch (f.code) {
    case 'unauthenticated':
      return
    case 'conflict':
      notify(text.toast.conflict, { type: 'warning', description: text.toast.conflictBody(null) })
      return
    case 'not_found':
      notify(text.toast.notFound, { type: 'error', description: text.toast.notFoundBody })
      return
    case 'forbidden':
      notify(text.toast.forbidden, { type: 'error', description: text.toast.forbiddenBody })
      return
    case 'read_only':
      notify(text.toast.readOnly, { type: 'error', description: f.message })
      return
    case 'not_allowed':
      notify(f.message, { type: 'error' })
      return
    case 'invalid':
      notify(f.issues.map((i) => i.message).join('；') || f.message, { type: 'error' })
      return
    case 'internal':
      notify(text.toast.internal, { type: 'error', description: f.message, action })
      return
    default:
      notify(text.toast.failed, { type: 'error', description: text.toast.failedBody, action })
  }
}

type Notice = NonNullable<Parameters<typeof toast>[1]>

/** Long enough to read, and longer for a warning or something to take back. What went wrong stays until it is closed. */
const staysFor = ({ type, action }: Notice) =>
  type === 'error' ? Number.POSITIVE_INFINITY : type === 'warning' || action ? 8000 : 5000

export function notify(title: string, options: Notice = {}) {
  toast(title, { duration: staysFor(options), ...options })
}

/** Takes back a notice given with this `id`, once it is no longer true. */
export const takeBack = (id: string) => toast.dismiss(id)
