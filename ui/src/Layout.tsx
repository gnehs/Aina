import './base.css'
import './Layout.css'
import { type ComponentProps, type CSSProperties, isValidElement, type ReactNode, useId } from 'react'
import { Button } from './Button'
import { cx } from './cx'
import { Day } from './Day'
import { localDay, parts } from './date/day'
import { ArrowLeft } from './glyphs'
import { appIcon } from './look'
import { text } from './text'
import type { GridProps, InlineProps, NavItemProps, NavProps, PageProps, SectionProps } from './types'

/** The words of a title, where a <br /> ends a line. */
const wordsOf = (node: ReactNode): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(wordsOf).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return node.type === 'br' ? '\n' : wordsOf(node.props.children)
  return ''
}
/** How large a poster may set its title: by its longest line, where a Latin letter is half as wide as a Chinese one. */
const lengthOf = (title: ReactNode) => {
  const lines = wordsOf(title).split('\n')
  const longest = Math.max(...lines.map((l) => [...l].reduce((n, c) => n + (c > '\u2e80' ? 1 : 0.55), 0)))
  return longest <= 5 ? 'short' : longest <= 9 ? 'medium' : 'long'
}

function Back({ label, onClick }: NonNullable<PageProps['back']>) {
  return (
    <Button variant="ghost" className="aina-back" onClick={onClick}>
      <ArrowLeft />
      {label}
    </Button>
  )
}

/** The head has a place for the cover, or for the app's icon in its colour (Layout.css). */
function Head({ title, description, actions, back, cover }: Omit<PageProps, 'children'>) {
  const icon = appIcon()
  return (
    <header className="aina-head" data-second={back ? '' : undefined} data-title={lengthOf(title)}>
      {back ? (
        <Back {...back} />
      ) : cover || icon ? (
        <div
          className="aina-cover"
          data-own={cover ? '' : undefined}
          style={icon ? ({ '--aina-app-icon': `url("${icon}")` } as CSSProperties) : undefined}
          aria-hidden="true"
        >
          {cover}
        </div>
      ) : null}
      <div className="aina-head-words">
        <h1 className="aina-title">{title}</h1>
        {description ? <p className="aina-lead">{description}</p> : null}
      </div>
      {actions ? <div className="aina-inline aina-head-actions">{actions}</div> : null}
    </header>
  )
}

export function Page({ title, description, actions, nav, back, cover, width = 'narrow', children }: PageProps) {
  return (
    <div className="aina-page" data-width={width} data-nav={nav ? '' : undefined}>
      {nav}
      <main className="aina-main">
        <Head title={title} description={description} actions={actions} back={back} cover={cover} />
        {children}
      </main>
    </div>
  )
}

/** The day a section is of. Read out in full, since what is seen leaves out what the page around it says. */
function DayHeading({ date }: { date: string }) {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(date)?.[0]
  if (!day) return date
  const { month, date: number, weekday } = parts(day)
  return (
    <time dateTime={day}>
      <span aria-hidden="true">
        <Day day={day} />
      </span>
      <span className="aina-sr">
        {text.date.spoken(month, number, text.date.weekdays[weekday] ?? '', day === localDay())}
      </span>
    </time>
  )
}

export function Section({ title, date, actions, children }: SectionProps) {
  const id = useId()
  return (
    <section className="aina-section" data-date={date === undefined ? undefined : ''} aria-labelledby={id}>
      <div className="aina-section-head">
        <h2 className="aina-heading" id={id}>
          {date === undefined ? title : <DayHeading date={date} />}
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
