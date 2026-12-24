import { useEffect, useRef } from 'react'

/** A reset changes what inputs hold without an `input` event: `read` runs once it has. */
export function useAfterReset(formOf: () => HTMLFormElement | null | undefined, read: () => void) {
  const latest = useRef({ formOf, read })
  latest.current = { formOf, read }
  useEffect(() => {
    const heard = (e: Event) => {
      if (e.target === latest.current.formOf()) setTimeout(() => latest.current.read())
    }
    document.addEventListener('reset', heard, true)
    return () => document.removeEventListener('reset', heard, true)
  }, [])
}
