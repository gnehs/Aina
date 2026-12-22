import { ApiError, type ApiFailure } from './client'

export const failureOf = (error: unknown): ApiFailure =>
  error instanceof ApiError ? error.failure : { code: 'network', message: String(error) }
