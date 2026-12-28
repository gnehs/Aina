import './base.css'
import './DetailList.css'
import type { DetailListProps, DetailRowProps } from './types'

export function DetailList({ children }: DetailListProps) {
  return <dl className="aina-details aina-block">{children}</dl>
}

export function DetailRow({ label, children, strong }: DetailRowProps) {
  return (
    <div data-strong={strong || undefined}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}
