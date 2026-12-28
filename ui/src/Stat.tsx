import './base.css'
import './Chart.css'
import './Data.css'
import './Progress.css'
import { useId } from 'react'
import { Figure } from './Figure'
import { formatNumber } from './format'
import { ArrowDown, ArrowUp } from './glyphs'
import { text } from './text'
import type { ProgressProps, StatProps } from './types'

export function Stat({ label, value, format, change, changeLabel, better, meta, main }: StatProps) {
  const up = (change ?? 0) > 0
  return (
    <div className="aina-stat aina-block" data-main={main || undefined}>
      <div className="aina-stat-label">{label}</div>
      <div
        className="aina-stat-value"
        data-said={typeof value === 'string' ? (/\d/.test(value) ? 'figure' : 'words') : undefined}
      >
        {value === null || value === undefined ? (
          text.noValue
        ) : (
          <Figure>{typeof value === 'string' ? value : formatNumber(value, format)}</Figure>
        )}
      </div>
      {change === undefined ? null : (
        <div className="aina-stat-change" data-good={change && better ? up === (better === 'up') : undefined}>
          {changeLabel}
          <span>
            {change ? up ? <ArrowUp /> : <ArrowDown /> : null}
            {change ? text.change(up, formatNumber(Math.abs(change), format)) : text.same}
          </span>
        </div>
      )}
      {meta ? <div className="aina-meta">{meta}</div> : null}
    </div>
  )
}

export function Progress({ label, value, detail }: ProgressProps) {
  const id = useId()
  const over = value !== null && value > 100
  return (
    <div className="aina-progress aina-block" data-over={over || undefined}>
      <div className="aina-progress-text">
        <span id={id}>{label}</span>
        {over ? <strong>{text.over(formatNumber(Math.max(1, Math.round(value - 100)), 'percent'))}</strong> : null}
        <span>{detail ?? (value === null ? null : formatNumber(value, 'percent'))}</span>
      </div>
      <div
        className="aina-progress-track"
        role="progressbar"
        aria-labelledby={id}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value === null ? undefined : Math.max(0, Math.min(100, value))}
        aria-valuetext={typeof detail === 'string' ? detail : undefined}
      >
        <div style={value === null ? undefined : { width: `${Math.max(0, Math.min(100, value))}%` }} />
      </div>
    </div>
  )
}
