import './base.css'
import './Chart.css'
import './Breakdown.css'
import { useWidth } from './ChartFrame'
import { formatNumber } from './format'
import { textWidth } from './Plot'
import type { BreakdownProps } from './types'

/** Shades there are for parts without a colour of their own. */
const shades = 5

/** One amount and all it is made of. Each part has its words right by it, so no colour has to be looked up. */
export function Breakdown({ label, parts, main, format = 'number' }: BreakdownProps) {
  const [width, watch] = useWidth()
  const total = parts.reduce((sum, p) => sum + Math.max(0, p.value), 0)
  const plain = parts.filter((p) => p.label !== main && !p.color)
  // Side by side, each over its own words, as long as those fit under it. Else one over the other.
  const across = parts.every(
    (p) =>
      (Math.max(0, p.value) / (total || 1)) * (width - 3 * parts.length) >=
      Math.max(textWidth(p.label), textWidth(formatNumber(p.value, format)) * 1.3) * 1.25 + 6,
  )
  return (
    <div className="aina-breakdown aina-block">
      <ul
        // biome-ignore lint/a11y/noRedundantRoles: Safari takes the role away from a list without bullets
        role="list"
        aria-label={label}
        ref={watch}
        data-across={across || undefined}
        // One over the other, the smallest still has room for its words, and the rest is shared out by size.
        style={across ? undefined : { minHeight: (total ? 72 : 0) + 31 * parts.length }}
      >
        {parts.map((p) => {
          const share = total ? Math.max(0, p.value) / total : 0
          const own = p.label === main
          return (
            <li key={p.label} data-main={own || undefined} style={{ flexGrow: share }}>
              <span
                className="aina-part"
                data-main={own || undefined}
                data-aina-color={p.color}
                data-shade={own || p.color ? undefined : Math.min(shades, plain.indexOf(p) + 1)}
                data-none={share === 0 || undefined}
              />
              <span>{p.label}</span>
              <strong>{formatNumber(p.value, format)}</strong>
              <small>{formatNumber(Math.round(share * 100), 'percent')}</small>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
