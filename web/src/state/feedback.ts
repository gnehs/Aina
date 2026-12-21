import { toast } from '@ui-sdk/react/toast'
import { ApiError, type ApiFailure } from '../api/client'
import type { ActorSnapshot } from '../domain'
import { text } from '../text'

export function actorName(actor: ActorSnapshot): string {
  switch (actor.kind) {
    case 'human':
      return actor.name
    case 'agent':
      return text.actor.agentFor(actor.name, actor.onBehalfOf.name)
    case 'automation':
      return text.actor.automation(actor.source)
  }
}

export const failureOf = (error: unknown): ApiFailure =>
  error instanceof ApiError ? error.failure : { code: 'network', message: String(error) }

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
      toast(text.toast.conflict, { type: 'warning', description: text.toast.conflictBody(null), duration: 9000 })
      return
    case 'not_found':
      toast(text.toast.notFound, { type: 'error', description: text.toast.notFoundBody })
      return
    case 'forbidden':
      toast(text.toast.forbidden, { type: 'error', description: text.toast.forbiddenBody })
      return
    case 'read_only':
      toast(text.toast.readOnly, { type: 'error', description: f.message })
      return
    case 'not_allowed':
      toast(text.toast.invalid, { type: 'error', description: f.message })
      return
    case 'invalid':
      toast(text.toast.invalid, { type: 'error', description: f.issues.map((i) => i.message).join('；') || f.message })
      return
    case 'internal':
      toast(text.toast.internal, { type: 'error', description: f.message, action, duration: 9000 })
      return
    default:
      toast(text.toast.failed, { type: 'error', description: text.toast.failedBody, action, duration: 9000 })
  }
}

export function notify(title: string, options?: Parameters<typeof toast>[1]) {
  toast(title, options)
}
