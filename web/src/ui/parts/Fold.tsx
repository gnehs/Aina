import './parts.css'
import { AinaIcon } from '@aina/ui'
import type { ReactNode } from 'react'

/** A part of the details that stays closed until someone wants it, such as the history of a document. */
export function Fold({
  title,
  count,
  open,
  children,
}: {
  title: ReactNode
  count?: number
  open?: boolean
  children: ReactNode
}) {
  return (
    <details className="fold" open={open}>
      <summary>
        <AinaIcon name="alt-arrow-right" />
        {title}
        {count === undefined ? null : <span className="fold-count">{count}</span>}
      </summary>
      {children}
    </details>
  )
}
