import type { ActionError, Outcome } from '../core/errors'

/** HTTP status for each outcome. not_found and "no access" are the same object, so the same bytes. */
export function statusOf(outcome: Outcome<unknown>): 200 | 403 | 404 | 409 | 422 | 500 {
  if (outcome.ok) return 200
  const byCode: Record<ActionError['code'], 403 | 404 | 409 | 422 | 500> = {
    not_found: 404,
    forbidden: 403,
    read_only: 409,
    not_allowed: 409,
    invalid: 422,
    conflict: 409,
    undo_conflict: 409,
    internal: 500,
  }
  return byCode[outcome.error.code]
}

/** The single serialization of an outcome, shared by HTTP bodies and MCP text content. */
export function renderOutcome(outcome: Outcome<unknown>): string {
  return JSON.stringify(outcome)
}
