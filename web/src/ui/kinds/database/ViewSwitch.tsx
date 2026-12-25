/** The view's name over an embedded database. For who may change the doc it is a button that offers the others. */
import { AinaIcon } from '@aina/ui'
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from '@ui-sdk/react/menu'
import { useContext, useEffect, useRef } from 'react'
import { text } from '../../../text'
import { EmbedsContext, ViewSetter } from '../doc/embeds'
import type { NamedTable } from './embedded'
import { viewIcons } from './viewIcons'

const t = text.doc.embed.database

export function ViewSwitch({
  blockId,
  label,
  current,
  tables,
  onOpen,
}: {
  blockId: string
  label: string
  /** The view shown; null when what the block names is not there. */
  current: string | null
  tables: readonly NamedTable[]
  /** Reads the list again: someone else may have made a view a moment ago. */
  onOpen: () => void
}) {
  const embeds = useContext(EmbedsContext)
  const setView = useContext(ViewSetter)
  const trigger = useRef<HTMLButtonElement>(null)
  // The block is drawn anew for another view, and the button that was pressed goes with the old one.
  useEffect(() => {
    if (embeds?.takeRefocus(blockId)) trigger.current?.focus({ preventScroll: true })
  })
  if (!setView) return current === null ? null : <span className="db-embed-view">{label}</span>
  return (
    <Menu presentation="auto" onOpenChange={(open) => open && onOpen()}>
      <MenuTrigger
        ref={trigger}
        className="aina-button db-embed-switch"
        data-small=""
        data-variant="ghost"
        aria-label={current === null ? undefined : t.change(label)}
        onKeyDown={(e) => {
          // The doc's own keys end at this block, and the change made here is one to take back from here.
          if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== 'z') return
          e.preventDefault()
          setView.travel(blockId, e.shiftKey ? 'redo' : 'undo')
        }}
      >
        <span className="db-embed-switch-name">{label}</span>
        <AinaIcon name="alt-arrow-down" />
      </MenuTrigger>
      <MenuContent className="aina-menu db-embed-views" align="start" sideOffset={6} aria-label={t.views}>
        <MenuRadioGroup value={current ?? ''} onValueChange={(view) => setView.choose(blockId, String(view))}>
          {tables.map((table) => (
            <MenuGroup key={table.id}>
              {tables.length > 1 ? <MenuGroupLabel className="aina-menu-label">{table.name}</MenuGroupLabel> : null}
              {table.views.map((v) => (
                <MenuRadioItem key={v.id} value={v.id} className="aina-menu-item" closeOnSelect>
                  <span className="aina-menu-icon">{viewIcons[v.type]}</span>
                  <span className="db-embed-switch-name">{v.name}</span>
                  <MenuItemIndicator className="db-embed-on">
                    <AinaIcon name="check" />
                  </MenuItemIndicator>
                </MenuRadioItem>
              ))}
            </MenuGroup>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  )
}
