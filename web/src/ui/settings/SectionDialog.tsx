import '../../styles/auth.css'
import '../../styles/settings.css'
import { AinaIcon } from '@aina/ui'
import { SheetContent, SheetDialog } from '@aina/ui/sheet'
import { DialogBackdrop, DialogClose, DialogTitle } from '@ui-sdk/react/dialog'
import { Fragment, type ReactNode, useEffect, useRef } from 'react'
import { backToSettingsList, closeSettings } from '../../state/router'
import { text } from '../../text'
import { useIsWide } from '../hooks'
import { PlaceContext } from '../unsaved'

export type DialogSection<Id extends string> = {
  readonly id: Id
  readonly label: string
  readonly icon: ReactNode
  /** Drawn only while its section is shown. */
  readonly content: ReactNode
}
export type SectionGroup<Id extends string> = {
  readonly id: string
  readonly title?: string
  readonly sections: readonly DialogSection<Id>[]
}

/**
 * The frame of the settings dialogs, the account's and a project's. The sections are at the side. Where there
 * is no room for both, they are a list that leads to one at a time.
 */
export function SectionDialog<Id extends string>({
  heading,
  open,
  current,
  listed,
  groups,
  onSelect,
  onEnter,
}: {
  heading: ReactNode
  open: boolean
  /** The section asked for. One that is not among `groups` shows the first. */
  current: Id
  /** Whether the address is the list itself, which a screen with no room for both shows alone. */
  listed: boolean
  groups: readonly SectionGroup<Id>[]
  /** Another section beside the one shown. */
  onSelect: (id: Id) => void
  /** From the list alone into a section, so that Back returns to the list. */
  onEnter: (id: Id) => void
}) {
  const wide = useIsWide()
  const all = groups.flatMap((g) => g.sections)
  const shown = all.find((s) => s.id === current) ?? all[0]
  const shownId = shown?.id
  const listOnly = !wide && listed

  /** Whoever opened it with the keys goes on from the section it shows. Anyone else is not shown a ring for it. */
  const byKeyboard = document.activeElement?.matches(':focus-visible:not(.settings, .settings *)') ?? false

  const body = useRef<HTMLDivElement>(null)
  const nav = useRef<HTMLElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new section starts at its top
  useEffect(() => {
    body.current?.scrollTo(0, 0)
  }, [shownId])

  // One of the two is gone from the screen now, and the keys may have been in it.
  const before = useRef({ listOnly, shownId })
  useEffect(() => {
    const was = before.current
    before.current = { listOnly, shownId }
    if (was.listOnly === listOnly) return
    if (!listOnly) title.current?.focus()
    else nav.current?.querySelector<HTMLElement>(`[data-section="${was.shownId}"]`)?.focus()
  }, [listOnly, shownId])

  if (!shown) return null
  return (
    <SheetDialog open={open} onOpenChange={(next) => (next ? undefined : closeSettings())}>
      <DialogBackdrop className="aina-backdrop" />
      <SheetContent
        className="aina-dialog settings"
        data-shows={listOnly ? 'list' : 'section'}
        initialFocus={byKeyboard ? (listOnly ? '.settings-link' : '[aria-current]') : 'content'}
      >
        <div className="settings-side" data-aina-on="side">
          <DialogTitle className="settings-title">{heading}</DialogTitle>
          <nav className="settings-nav" aria-label={text.settings.sections} ref={nav}>
            {groups.map((g) => (
              <div key={g.id} className="settings-group">
                {g.title ? (
                  <h3 id={`settings-${g.id}`} className="settings-group-title">
                    {g.title}
                  </h3>
                ) : null}
                <ul className="settings-links" aria-labelledby={g.title ? `settings-${g.id}` : undefined}>
                  {g.sections.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        className="settings-link"
                        data-section={s.id}
                        aria-current={s.id === shown.id && !listOnly ? 'page' : undefined}
                        onClick={() => (listOnly ? onEnter(s.id) : onSelect(s.id))}
                      >
                        {s.icon}
                        {s.label}
                        <AinaIcon name="alt-arrow-right" className="settings-go" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
        <div className="settings-main">
          <div className="settings-head">
            <button
              type="button"
              className="aina-icon-button settings-back"
              aria-label={text.settings.back}
              onClick={backToSettingsList}
            >
              <AinaIcon name="alt-arrow-left" />
            </button>
            <h2 ref={title} tabIndex={-1}>
              {shown.label}
            </h2>
          </div>
          <div className="settings-body" ref={body}>
            <PlaceContext value="settings">
              {listOnly ? null : <Fragment key={shown.id}>{shown.content}</Fragment>}
            </PlaceContext>
          </div>
        </div>
        <DialogClose className="aina-icon-button settings-close" type="button" aria-label={text.settings.close}>
          <AinaIcon name="close" />
        </DialogClose>
      </SheetContent>
    </SheetDialog>
  )
}
