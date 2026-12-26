import { AinaIcon, IconButton } from '@aina/ui'
/** The tables of a database, side by side as the sheets of a workbook are: going to one, making one, and naming, copying, moving and deleting it. */
import { createMenuController, Menu, MenuContent, MenuSeparator } from '@ui-sdk/react/menu'
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { limits } from '../../../../../server/src/kinds/database/model'
import { text } from '../../../text'
import { InlineRename } from '../../InlineRename'
import { startDrag } from './drag'
import { Item } from './menus'
import type { TableInfo, TableOp } from './tables'

const t = text.database.tables

export function TableTabs({
  tables,
  current,
  editable,
  panelId,
  renaming,
  onRename,
  onSelect,
  onChange,
}: {
  tables: readonly TableInfo[]
  current: string
  editable: boolean
  /** The element that shows the current table. */
  panelId: string
  /** The table whose name is being typed. */
  renaming: string | null
  onRename: (tableId: string | null) => void
  onSelect: (tableId: string) => void
  onChange: (op: TableOp) => void
}) {
  const list = useRef<HTMLDivElement>(null)
  const [menu] = useState(() => createMenuController<string>())
  /** While one is dragged: the tab it would go before, or the end of the row. */
  const [drop, setDrop] = useState<{ readonly id: string; readonly before: string | null } | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the tab to show is the one that is current now
  useEffect(() => {
    list.current?.querySelector('[data-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [current, tables, renaming])

  const move = (id: string, after: string | null) => {
    if (after !== id && tables[tables.findIndex((x) => x.id === id) - 1]?.id !== (after ?? undefined)) {
      onChange({ op: 'move', table: id, after })
    }
  }
  /** The tabs with nothing between them but gaps, so the nearest middle says where a dragged one goes. */
  const beforeAt = (x: number) => {
    const tabs = [...(list.current?.querySelectorAll<HTMLElement>('[data-table]') ?? [])]
    const next = tabs.find((el) => {
      const { left, width } = el.getBoundingClientRect()
      return x < left + width / 2
    })
    return next?.dataset.table ?? null
  }
  const openMenu = (id: string, anchor: HTMLElement) => void menu.open({ payload: id, anchor })
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const tabs = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')]
    const at = tabs.indexOf(document.activeElement as HTMLElement)
    if (at === -1) return
    if (e.key === 'F2' && editable) {
      e.preventDefault()
      return onRename(tabs[at]?.dataset.table ?? null)
    }
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: tabs.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    tabs[(to + tabs.length) % tabs.length]?.focus()
  }

  return (
    <div className="db-tables">
      <div className="aina-trough db-tabs" role="tablist" aria-label={t.label} ref={list} onKeyDown={onKeyDown}>
        {tables.map((table) => {
          const here = table.id === current
          return renaming === table.id ? (
            <div key={table.id} className="aina-trough-item db-tab" data-current={here || undefined}>
              <InlineRename
                className="db-tab-name"
                initial={table.name}
                onCommit={(name) => {
                  onRename(null)
                  onChange({ op: 'rename', table: table.id, name })
                }}
                onCancel={() => onRename(null)}
              />
            </div>
          ) : (
            <button
              key={table.id}
              type="button"
              role="tab"
              className="aina-trough-item db-tab"
              aria-selected={here}
              aria-controls={here ? panelId : undefined}
              aria-haspopup={here && editable ? 'menu' : undefined}
              tabIndex={here ? 0 : -1}
              data-table={table.id}
              data-current={here || undefined}
              data-dragged={drop?.id === table.id || undefined}
              data-drop={drop && drop.before === table.id ? '' : undefined}
              // The one on screen has nowhere to go: a second press opens what can be done with it.
              onClick={(e) => {
                if (!here) onSelect(table.id)
                else if (editable && e.detail < 2) openMenu(table.id, e.currentTarget)
              }}
              onDoubleClick={() => {
                if (!editable) return
                // The first of the two presses opened it.
                menu.close()
                onRename(table.id)
              }}
              onContextMenu={(e) => {
                if (!editable) return
                e.preventDefault()
                openMenu(table.id, e.currentTarget)
              }}
              onPointerDown={(e) => {
                if (!editable || tables.length === 1) return
                let before: string | null = null
                startDrag(e, {
                  onStart: () => {},
                  onMove: ({ x }) => {
                    before = beforeAt(x)
                    setDrop({ id: table.id, before })
                  },
                  onEnd: (dropped) => {
                    setDrop(null)
                    const rest = tables.filter((x) => x.id !== table.id)
                    const at = before === null ? rest.length : rest.findIndex((x) => x.id === before)
                    if (dropped && before !== table.id) move(table.id, rest[at - 1]?.id ?? null)
                  },
                })
              }}
            >
              <span>{table.name}</span>
              {here && editable ? <AinaIcon name="alt-arrow-down" /> : null}
            </button>
          )
        })}
        {drop && drop.before === null ? <span className="db-tabs-end" aria-hidden="true" /> : null}
      </div>
      {editable ? (
        <IconButton
          label={t.add}
          title={tables.length >= limits.tables ? t.full(limits.tables) : t.add}
          disabled={tables.length >= limits.tables}
          onClick={() => {
            const taken = new Set(tables.map((x) => x.name))
            let n = tables.length + 1
            while (taken.has(t.newName(n))) n++
            onChange({ op: 'add', name: t.newName(n) })
          }}
        >
          <AinaIcon name="add" />
        </IconButton>
      ) : null}
      <Menu
        controller={menu}
        presentation="auto"
        onAction={(action) => {
          const id = menu.getPayload()
          const i = tables.findIndex((x) => x.id === id)
          if (!id || i === -1) return
          if (action === 'rename') onRename(id)
          else if (action === 'duplicate') onChange({ op: 'duplicate', table: id })
          else if (action === 'left') move(id, tables[i - 2]?.id ?? null)
          else if (action === 'right') move(id, tables[i + 1]?.id ?? null)
          else if (action === 'delete') onChange({ op: 'delete', table: id })
        }}
      >
        <MenuContent<string>
          className="aina-menu"
          align="start"
          sideOffset={4}
          aria-label={t.menu(tables.find((x) => x.id === menu.getPayload())?.name ?? '')}
        >
          {({ payload }) => {
            const i = tables.findIndex((x) => x.id === payload)
            return (
              <>
                <Item value="rename" icon={<AinaIcon name="pen" />}>
                  {t.rename}
                </Item>
                <Item value="duplicate" icon={<AinaIcon name="copy" />} disabled={tables.length >= limits.tables}>
                  {t.duplicate}
                </Item>
                <Item value="left" icon={<AinaIcon name="arrow-left" />} disabled={i <= 0}>
                  {t.left}
                </Item>
                <Item value="right" icon={<AinaIcon name="arrow-right" />} disabled={i === tables.length - 1}>
                  {t.right}
                </Item>
                <MenuSeparator className="aina-menu-separator" />
                <Item
                  value="delete"
                  icon={<AinaIcon name="trash-bin-minimalistic" />}
                  destructive
                  disabled={tables.length === 1}
                >
                  {t.delete}
                </Item>
              </>
            )
          }}
        </MenuContent>
      </Menu>
    </div>
  )
}
