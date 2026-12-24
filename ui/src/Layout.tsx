import './base.css'
import './Layout.css'
import { type ComponentProps, useId } from 'react'
import { cx } from './cx'
import type { GridProps, InlineProps, NavItemProps, NavProps, PageProps, SectionProps } from './types'

export function Page({ title, description, actions, nav, width = 'narrow', children }: PageProps) {
  return (
    <div className="aina-page" data-width={width} data-nav={nav ? '' : undefined}>
      {nav}
      <main className="aina-main">
        <header className="aina-head">
          <div>
            <h1 className="aina-title">{title}</h1>
            {description ? <p className="aina-lead">{description}</p> : null}
          </div>
          {actions ? <div className="aina-inline">{actions}</div> : null}
        </header>
        {children}
      </main>
    </div>
  )
}

export function Section({ title, actions, children }: SectionProps) {
  const id = useId()
  return (
    <section className="aina-section" aria-labelledby={id}>
      <div className="aina-section-head">
        <h2 className="aina-heading" id={id}>
          {title}
        </h2>
        {actions ? <div className="aina-inline">{actions}</div> : null}
      </div>
      {children}
    </section>
  )
}

export function Nav({ label, children }: NavProps) {
  const id = useId()
  return (
    <nav className="aina-nav" aria-labelledby={id}>
      <h2 className="aina-heading" id={id}>
        {label}
      </h2>
      <ul>{children}</ul>
    </nav>
  )
}

export function NavItem({ current, onClick, children }: NavItemProps) {
  return (
    <li>
      <button type="button" className="aina-nav-item" aria-current={current ? 'page' : undefined} onClick={onClick}>
        {children}
      </button>
    </li>
  )
}

export function Inline({ end, className, ...rest }: InlineProps) {
  return <div {...rest} className={cx('aina-inline', className)} data-end={end || undefined} />
}

export function Stack({ className, ...rest }: ComponentProps<'div'>) {
  return <div {...rest} className={cx('aina-stack', className)} />
}

export function Grid({ size = 'small', phoneColumns, children }: GridProps) {
  return (
    <div className="aina-grid" data-size={size} data-phone={phoneColumns}>
      {children}
    </div>
  )
}
