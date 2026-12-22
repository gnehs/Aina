import { useEffect, useRef, useState } from 'react'
import { text as serverText } from '../../../../server/src/core/text'
import { failureOf } from '../../state/feedback'
import { text } from '../../text'

/** Why a call failed, to show where the person is. */
export function reasonOf(error: unknown): string {
  const f = failureOf(error)
  if (f.code === 'invalid') return f.issues.map((i) => i.message).join('；') || f.message
  if (f.code === 'network') return text.boot.offlineBody
  if (f.code === 'not_found') return text.toast.notFoundBody
  return f.message
}

/**
 * Whether asking the same again could go differently: a file the server refuses stays refused. A busy
 * server answers with the same code as a refusal, so only its words tell them apart.
 */
const worthAsking = (error: unknown) => {
  const f = failureOf(error)
  return f.code === 'network' || f.code === 'internal' || f.message === serverText.imports.unreadable.busy
}

/**
 * The answer to the latest question. `key` says what is asked and null asks nothing. A new key stops the
 * request before it, and an answer to an older key is never shown, however late it comes. The last answer
 * stays on screen while the next one is read.
 */
export function usePreview<T>(key: string | null, ask: (signal: AbortSignal) => Promise<T>) {
  type Answer = { key: string | null; data: T | null; error: string | null; retry: boolean }
  const [last, setLast] = useState<Answer>({ key: null, data: null, error: null, retry: false })
  const [attempt, setAttempt] = useState(0)
  const asking = useRef(ask)
  asking.current = ask
  const wanted = key === null ? null : `${attempt} ${key}`

  useEffect(() => {
    if (wanted === null) return
    const abort = new AbortController()
    asking.current(abort.signal).then(
      (data) => !abort.signal.aborted && setLast({ key: wanted, data, error: null, retry: false }),
      (error) => {
        if (abort.signal.aborted) return
        setLast((now) => ({ key: wanted, data: now.data, error: reasonOf(error), retry: worthAsking(error) }))
      },
    )
    return () => abort.abort()
  }, [wanted])

  return {
    data: last.data,
    error: wanted !== null && last.key === wanted ? last.error : null,
    retry: wanted !== null && last.key === wanted && last.retry,
    busy: wanted !== null && last.key !== wanted,
    again: () => setAttempt((n) => n + 1),
  }
}
