import './base.css'
import './Data.css'
import type { ReactNode } from 'react'
import { CheckCircle, DangerCircle, DangerTriangle } from './glyphs'
import { pageLook } from './look'
import type { BadgeProps, CardProps, EmptyStateProps, ListItemProps, ListProps, NoticeProps } from './types'

function Title({ onClick, children }: { onClick?: () => void; children: ReactNode }) {
  return onClick ? (
    <button type="button" className="aina-item-title" onClick={onClick}>
      {children}
    </button>
  ) : (
    <div className="aina-item-title">{children}</div>
  )
}

export function List({ label, children }: ListProps) {
  return (
    // biome-ignore lint/a11y/noRedundantRoles: Safari takes the role away from a list without bullets
    <ul className="aina-list" role="list" aria-label={label}>
      {children}
    </ul>
  )
}

export function ListItem({ title, meta, icon, actions, onClick }: ListItemProps) {
  return (
    <li className="aina-item">
      {icon ? <span className="aina-item-icon">{icon}</span> : null}
      <div className="aina-item-main">
        <Title onClick={onClick}>{title}</Title>
        {meta ? <div className="aina-meta">{meta}</div> : null}
      </div>
      {actions ? <div className="aina-item-actions">{actions}</div> : null}
    </li>
  )
}

export function Card({ title, meta, icon, children, onClick }: CardProps) {
  return (
    <div className="aina-card">
      {icon ? <span className="aina-card-icon">{icon}</span> : null}
      {title ? <Title onClick={onClick}>{title}</Title> : null}
      {meta ? <div className="aina-meta">{meta}</div> : null}
      {children}
    </div>
  )
}

/** With a look, a state is said by a shape as well as a colour: a green app's "done" and a red app's "over" still read. */
const signs = { neutral: null, accent: null, success: CheckCircle, warning: DangerTriangle, danger: DangerCircle }

export function Badge({ tone = 'neutral', children }: BadgeProps) {
  const Sign = pageLook() ? signs[tone] : null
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
