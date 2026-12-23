import './parts.css'
import { AinaIcon } from '@aina/ui'
import type { ReactNode } from 'react'

/** A part of the details that stays closed until someone wants it, such as the history of a document. */
export function Fold({
  title,
  count,
  open,
  onToggle,
  children,
}: {
  title: ReactNode
  count?: number | string
  open?: boolean
  /** With `open` kept up to date from here, it can be opened again after someone closed it. */
  onToggle?: (open: boolean) => void
  children: ReactNode
}) {
  return (
    <details className="fold" open={open} onToggle={(e) => onToggle?.(e.currentTarget.open)}>
      <summary>
        <AinaIcon name="alt-arrow-right" />
        {title}
        {count === undefined ? null : <span className="fold-count">{count}</span>}
      </summary>
      {children}
    </details>
  )
}
