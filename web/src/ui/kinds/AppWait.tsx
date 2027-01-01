import './alone.css'
import { useLayoutEffect, useState } from 'react'
import { text } from '../../text'
import { NodeIcon } from '../icons'

/** How long a wait goes on before it is shown: most are over by then. */
const LATE_MS = 400

/** When the wait on screen began. */
let waiting: number | null = null

/**
 * An app on its way: its own icon with a ring going round it. Its code, what Aina knows of it and its page are
 * waited for one after another, each with one of these, and the next goes on from where the one before was.
 */
export function AppWait({ icon }: { icon: string | null }) {
  const [{ since, gone }] = useState(() => {
    const now = performance.now()
    const since = waiting ?? now
    return { since, gone: now - since }
  })
  useLayoutEffect(() => {
    waiting = since
    return () => {
      waiting = null
    }
  }, [since])
  return (
    <div className="alone late" style={{ animationDelay: `${LATE_MS - gone}ms` }}>
      <div className="app-wait">
        <svg
          viewBox="0 0 64 64"
          fill="none"
          className="spin"
          style={{ animationDelay: `${-gone}ms` }}
          aria-hidden="true"
        >
          <circle cx="32" cy="32" r="30" />
          <path d="M32 2A30 30 0 0 1 62 32" />
        </svg>
        <NodeIcon kind="app" icon={icon} size={28} />
        <span className="visually-hidden">{text.app.loading}</span>
      </div>
    </div>
  )
}
