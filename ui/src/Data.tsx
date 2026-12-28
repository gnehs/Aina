import './base.css'
import './Chart.css'
import './Data.css'
import type { ReactNode } from 'react'
import { Figure } from './Figure'
import { CheckCircle, DangerCircle, DangerTriangle } from './glyphs'
import type { BadgeProps, CardProps, EmptyStateProps, ListItemProps, ListProps, NoticeProps, TileProps } from './types'

function Title({ onClick, current, children }: { onClick?: () => void; current?: boolean; children: ReactNode }) {
  return onClick ? (
    <button type="button" className="aina-item-title" aria-current={current || undefined} onClick={onClick}>
      {children}
    </button>
  ) : (
    <div className="aina-item-title">{children}</div>
  )
}

export function List({ label, children }: ListProps) {
  return (
    // biome-ignore lint/a11y/noRedundantRoles: Safari takes the role away from a list without bullets
    <ul className="aina-list aina-block" role="list" aria-label={label}>
      {children}
    </ul>
  )
}

export function ListItem({ title, meta, icon, value, actions, onClick, current }: ListItemProps) {
  return (
    <li
      className="aina-item"
      data-current={current || undefined}
      aria-current={onClick ? undefined : current || undefined}
    >
      {icon ? <span className="aina-item-icon">{icon}</span> : null}
      <div className="aina-item-main">
        <Title onClick={onClick} current={current}>
          {title}
        </Title>
        {meta ? <div className="aina-meta">{meta}</div> : null}
      </div>
      {value === undefined || value === null ? null : <div className="aina-item-value">{value}</div>}
      {actions ? <div className="aina-item-actions">{actions}</div> : null}
    </li>
  )
}

export function Tile({ color, children }: TileProps) {
  return (
    <span className="aina-tile" data-aina-color={color} aria-hidden="true">
      {children}
    </span>
  )
}

/** What matters most is read first: on the main card its figure, on any other what the figure is of. */
export function Card({ label, title, value, meta, icon, main, shape, children, onClick }: CardProps) {
  const name = title ? <Title onClick={onClick}>{title}</Title> : null
  const said = (
    <>
      {icon ? <span className="aina-card-icon">{icon}</span> : null}
      {label ? <div className="aina-card-label">{label}</div> : null}
      {main ? null : name}
      {value ? (
        <div className="aina-card-value">
          <Figure>{value}</Figure>
        </div>
      ) : null}
      {main ? name : null}
      {meta ? <div className="aina-meta">{meta}</div> : null}
    </>
  )
  return (
    <div className="aina-card aina-block" data-main={main || undefined} data-shape={shape}>
      {shape ? <div className="aina-ticket">{said}</div> : said}
      {shape && children ? <div className="aina-ticket aina-stub">{children}</div> : children}
    </div>
  )
}

/** A state is said by a shape as well as a colour: a green app's "done" and a red app's "over" still read. */
const signs = { neutral: null, accent: null, success: CheckCircle, warning: DangerTriangle, danger: DangerCircle }

export function Badge({ tone = 'neutral', children }: BadgeProps) {
  const Sign = signs[tone]
  return (
    <span className="aina-badge" data-tone={tone}>
      {Sign ? <Sign /> : null}
      {children}
    </span>
  )
}

export function Notice({ tone = 'neutral', title, children, action }: NoticeProps) {
  return (
    <div className="aina-notice" data-tone={tone} role={tone === 'danger' ? 'alert' : 'status'}>
      <div>
        {title ? <strong>{title}</strong> : null}
        {children}
      </div>
      {action}
    </div>
  )
}

export function EmptyState({ title, children, action }: EmptyStateProps) {
  return (
    <div className="aina-empty">
      <h2 className="aina-heading">{title}</h2>
      {children ? <div>{children}</div> : null}
      {action}
    </div>
  )
}
