import { text } from '../text'
import { ApiError, type ApiFailure } from './client'

export const failureOf = (error: unknown): ApiFailure =>
  error instanceof ApiError ? error.failure : { code: 'network', message: String(error) }

/** Why, in the server's words. What is wrong with several fields has a message for each. */
export const whyOf = (f: ApiFailure): string =>
  (f.code === 'invalid' && text.joins.clauses(f.issues.map((i) => i.message))) || f.message
