/** What the list of runs shows after it was read again. */
type Run = { readonly runId: number; readonly error?: string }

/**
 * Newest first. A run the person has opened stays although newer ones pushed it out of what was asked for,
 * so it does not close under their eyes.
 */
export function keepOpened<R extends Run>(
  before: readonly R[],
  read: readonly R[],
  opened: ReadonlySet<number>,
  failedOnly: boolean,
): R[] {
  const last = read[read.length - 1]?.runId ?? Number.POSITIVE_INFINITY
  return [...read, ...before.filter((r) => r.runId < last && opened.has(r.runId) && (!failedOnly || r.error))]
}
