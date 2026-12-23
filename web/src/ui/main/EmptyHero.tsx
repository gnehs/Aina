import type { ReactNode } from 'react'

/** A page with nothing on it but why, and in `children` what to do next when there is something. */
export function EmptyHero({
  title,
  body,
  icon,
  children,
}: {
  title: string
  body: string
  icon?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="page">
      <div className="empty-hero">
        {icon}
        <h1>{title}</h1>
        <p>{body}</p>
        {children}
      </div>
    </div>
  )
}
