import { useCallback, useEffect, useRef, useState } from 'react'
import type { Question, Shelf } from './live'
import type { AinaError } from './types'

/** A question of a shelf as a part of the page shows it: at once when it was asked before, and changed with the data. */
export function useAnswer<T, A, Shown>(shelf: Shelf<T, A>, question: Question<T, A>) {
  const { key } = question
  const [first] = useState(() => shelf.peek(key))
  const [data, setData] = useState(() => (first === null ? null : (JSON.parse(first) as Shown)))
  const [error, setError] = useState<AinaError | null>(null)
  // Another object at every render, and the same question as long as its key is.
  const now = useRef({ question, has: first })
  useEffect(() => {
    now.current.question = question
  })
  useEffect(() => {
    void key
    return shelf.subscribe(now.current.question, {
      // What it shows of another question stays until there is an answer to this one.
      has: now.current.has,
      onData(json) {
        now.current.has = json
        setData(JSON.parse(json) as Shown)
        setError(null)
      },
      onError(e) {
        // The next answer is told even when it says what is still there: the error has to go.
        now.current.has = null
        setError(e)
      },
    })
  }, [shelf, key])
  const refresh = useCallback(() => shelf.refresh(now.current.question.key), [shelf])
  return { data, error, refresh }
}
