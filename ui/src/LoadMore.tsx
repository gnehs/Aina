import './base.css'
import './LoadMore.css'
import { useEffect, useState } from 'react'
import { Button } from './Button'
import { text } from './text'
import type { LoadMoreProps } from './types'

/** A read that failed leaves `shown` as it was: after this long the button can be pressed again. */
const GIVE_UP_MS = 10_000

export function LoadMore({ shown, total, onLoadMore }: LoadMoreProps) {
  const now = `${shown}/${total}`
  const [asked, setAsked] = useState<string | null>(null)
  if (asked !== null && asked !== now) setAsked(null)
  const busy = asked === now
  useEffect(() => {
    if (!busy) return
    const timer = setTimeout(() => setAsked(null), GIVE_UP_MS)
    return () => clearTimeout(timer)
  }, [busy])

  if (shown >= total) return null
  return (
    <div className="aina-load-more">
      <Button
        busy={busy}
        onClick={() => {
          setAsked(now)
          onLoadMore()
        }}
      >
        {text.loadMore(total - shown)}
      </Button>
    </div>
  )
}
