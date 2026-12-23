/** What an action or the platform refused. Nothing here needs a page: a server's program uses it too. */
import type { AinaError, ErrorCode } from './types'

export type Failure = { code: ErrorCode; message: string; issues?: { path: string; message: string }[] }
export class ApiError extends Error implements AinaError {
  readonly code: ErrorCode
  readonly issues: { path: string; message: string }[]
  constructor(failure: Failure) {
    super(failure.message)
    this.name = 'AinaError'
    this.code = failure.code
    this.issues = failure.issues ?? []
  }
}
export const toAinaError = (e: unknown): AinaError =>
  e instanceof ApiError ? e : new ApiError({ code: 'internal', message: e instanceof Error ? e.message : String(e) })
