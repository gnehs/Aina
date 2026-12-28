import './base.css'
import './Chart.css'
import './Breakdown.css'
import { useId } from 'react'
import { Figure } from './Figure'
import { formatNumber } from './format'
import type { BreakdownProps } from './types'

/** Shades there are for parts without a colour of their own. */
const shades = 5

/** One amount and all it is made of. The list says it in words, so the bar is only for the eye. */
export function Breakdown({ title, value, meta, parts, main, format = 'number' }: BreakdownProps) {
  const id = useId()
  const total = parts.reduce((sum, p) => sum + Math.max(0, p.value), 0)
  const plain = parts.filter((p) => p.label !== main && !p.color)
  const look = (p: BreakdownProps['parts'][number]) => ({
    'data-main': p.label === main || undefined,
    'data-aina-color': p.label === main ? undefined : p.color,
    'data-shade': p.label === main || p.color ? undefined : Math.min(shades, plain.indexOf(p) + 1),
  })
  return (
    <section className="aina-breakdown aina-block" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      <div className="aina-stat-value">
        <Figure>{value}</Figure>
      </div>
      {meta ? <div className="aina-meta">{meta}</div> : null}
      <div className="aina-parts" aria-hidden="true">
        {parts.map((p) =>
          p.value > 0 ? <span key={p.label} className="aina-part" {...look(p)} style={{ flexGrow: p.value }} /> : null,
        )}
      </div>
      {/* biome-ignore lint/a11y/noRedundantRoles: Safari takes the role away from a list without bullets */}
      <ul role="list">
        {parts.map((p) => (
          <li key={p.label} data-main={p.label === main || undefined}>
            <span className="aina-part" {...look(p)} />
            <span>{p.label}</span>
            <strong>{formatNumber(p.value, format)}</strong>
            <small>{total ? formatNumber(Math.round((Math.max(0, p.value) / total) * 100), 'percent') : null}</small>
          </li>
        ))}
      </ul>
    </section>
  )
}
