import './base.css'
import './Loading.css'
import { Spinner } from './glyphs'
import { text } from './text'
import type { LoadingProps } from './types'

export function Loading({ of = 'list', count = 3, children = text.loading }: LoadingProps) {
  if (of === 'spinner')
    return (
      <div className="aina-loading" role="status">
        <Spinner />
        {children}
      </div>
    )
  return (
    <div className="aina-skeleton" data-of={of} role="status">
      <span className="aina-sr">{children}</span>
      {Array.from({ length: count }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: they are all alike and never move
        <span key={i} className="aina-skeleton-block" />
      ))}
    </div>
  )
}
