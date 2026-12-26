import { AinaIcon, Button } from '@aina/ui'
import { noAutofill } from '@aina/ui/no-autofill'
/** The views of a table: going from one to another, adding one, and what each is called and laid out by. */
import { Menu, MenuContent, MenuTrigger } from '@ui-sdk/react/menu'
import { createPopoverController, Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@ui-sdk/react/popover'
import { useId, useRef, useState } from 'react'
import {
  type Column,
  fitsSlot,
  limits,
  slotColumn,
  slotsOf,
  type View,
  type ViewConfig,
  type ViewType,
  viewTypes,
} from '../../../../../server/src/kinds/database/model'
import { text } from '../../../text'
import { Item } from './menus'
import type { ViewChange, ViewPatch } from './session'
import { Grip, sorts, useAskedOrder, useSorting } from './sorting'
import { keepComposing } from './values'
import { viewIcons } from './viewIcons'

const t = text.database.views

function freeName(type: ViewType, views: readonly View[]): string {
  const taken = new Set(views.map((v) => v.name))
  const base = t.newName(t.types[type])
  // The view a table starts with is named for its type alone, so the next of that type is the second.
  for (let n = views.some((v) => v.type === type) ? 2 : 1; ; n++) {
    const name = n === 1 ? base : `${base} ${n}`
    if (!taken.has(name)) return name
  }
}

type Props = {
  views: readonly View[]
  current: string
  columns: readonly Column[]
  /** Of the current view, with what was just changed in it. */
  config: ViewConfig
  editable: boolean
  onSelect: (viewId: string) => void
  onChange: (change: ViewChange) => Promise<unknown>
  onView: (patch: ViewPatch) => void
}

/** One button, so the views of a table are not taken for more tables beside it. */
export function ViewMenu({ views, current, columns, config, editable, onSelect, onChange, onView }: Props) {
  const [list] = useState(() => createPopoverController())
  const [settings] = useState(() => createPopoverController())
  const trigger = useRef<HTMLButtonElement>(null)
  // Kept here, which stays while the list is closed and opened again.
  const [ordered, move] = useAskedOrder(views, (viewId, after) => onChange({ op: 'move', viewId, after }))
  const view = views.find((v) => v.id === current)
  if (!view || (!editable && views.length === 1)) return null
  return (
    <div className="db-views">
      <Popover controller={list} presentation="auto">
        <PopoverTrigger
          ref={trigger}
          className="aina-button db-view"
          data-small=""
          data-variant="ghost"
          aria-label={t.current(view.name)}
        >
          {viewIcons[view.type]}
          <span className="db-view-name">{view.name}</span>
          <AinaIcon name="alt-arrow-down" />
        </PopoverTrigger>
        <PopoverContent
          className="aina-popover db-popover"
          align="start"
          sideOffset={6}
          initialFocus=".db-view-pick[aria-current]"
        >
          <PopoverTitle className="aina-popover-title">{t.label}</PopoverTitle>
          <ViewList
            views={ordered}
            current={current}
            editable={editable}
            onSelect={(id) => {
              list.close()
              onSelect(id)
            }}
            onMove={move}
          />
          {editable ? (
            <div className="db-popover-foot">
              <Menu
                presentation="auto"
                onAction={(value) => {
                  const type = viewTypes.find((x) => x === value)
                  if (!type) return
                  list.close()
                  void onChange({ op: 'add', name: freeName(type, views), type })
                }}
              >
                <MenuTrigger
                  className="aina-button"
                  data-small=""
                  data-variant="ghost"
                  disabled={views.length >= limits.views}
                >
                  <AinaIcon name="add" />
                  {t.add}
                </MenuTrigger>
                <MenuContent className="aina-menu" align="start" sideOffset={4} aria-label={t.add}>
                  <p className="aina-menu-label db-menu-note">{t.addHint}</p>
                  {viewTypes.map((type) => (
                    <Item key={type} value={type} icon={viewIcons[type]}>
                      {t.types[type]}
                    </Item>
                  ))}
                </MenuContent>
              </Menu>
              <Button
                small
                variant="ghost"
                onClick={() => {
                  list.close()
                  void settings.open({ anchor: trigger.current ?? undefined })
                }}
              >
                <AinaIcon name="tuning-2" />
                {t.settingsItem}
              </Button>
            </div>
          ) : null}
        </PopoverContent>
      </Popover>
      <Popover controller={settings} presentation="auto">
        <PopoverContent className="aina-popover db-popover" align="start" sideOffset={6}>
          <PopoverTitle className="aina-popover-title">{t.settings(view.name)}</PopoverTitle>
          <ViewSettings
            key={view.id}
            view={view}
            alone={views.length === 1}
            columns={columns}
            config={config}
            onChange={onChange}
            onView={onView}
          />
        </PopoverContent>
      </Popover>
    </div>
  )
}

function ViewList({
  views,
  current,
  editable,
  onSelect,
  onMove,
}: Pick<Props, 'views' | 'current' | 'editable' | 'onSelect'> & {
  onMove: (viewId: string, after: string | null) => void
}) {
  const [list, status] = useSorting(views, onMove)
  return (
    <>
      {status}
      <ul ref={list} className="db-view-list db-sorted" data-scrolls="">
        {views.map((v) => (
          <li key={v.id} {...sorts(v.id)}>
            <button
              type="button"
              className="db-view-pick"
              aria-current={v.id === current ? 'true' : undefined}
              onClick={() => onSelect(v.id)}
            >
              {viewIcons[v.type]}
              <span className="db-view-name">{v.name}</span>
              {v.id === current ? <AinaIcon name="check" className="db-view-on" /> : null}
            </button>
            {editable && views.length > 1 ? <Grip label={t.moveOf(v.name)} /> : null}
          </li>
        ))}
      </ul>
    </>
  )
}

function ViewSettings({
  view,
  alone,
  columns,
  config,
  onChange,
  onView,
}: Pick<Props, 'columns' | 'config' | 'onChange' | 'onView'> & {
  view: View
  /** The only view there is, which stays. */
  alone: boolean
}) {
  const id = useId()
  const rename = (words: string) => {
    const name = words.trim()
    if (name && name !== view.name) void onChange({ op: 'rename', viewId: view.id, name })
  }
  return (
    <div className="db-panel">
      <div className="db-field">
        <label className="aina-label" htmlFor={id}>
          {t.name}
        </label>
        <input
          id={id}
          className="aina-input"
          {...noAutofill}
          defaultValue={view.name}
          maxLength={limits.name}
          onBlur={(e) => rename(e.currentTarget.value)}
          onKeyDown={(e) => {
            keepComposing(e)
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) rename(e.currentTarget.value)
          }}
        />
      </div>
      {slotsOf[view.type].map((slot) => {
        const fitting = columns.filter((c) => fitsSlot(slot, c))
        return (
          <div className="db-field" key={slot}>
            <label className="aina-label" htmlFor={`${id}-${slot}`}>
              {slot === 'date' && view.type === 'timeline' ? t.start : t.slots[slot]}
            </label>
            <select
              id={`${id}-${slot}`}
              className="aina-input aina-select"
              value={slotColumn(slot, config, columns)?.id ?? ''}
              onChange={(e) => onView({ [slot]: e.currentTarget.value || null })}
            >
              {slot === 'end' || fitting.length === 0 ? (
                <option value="">{fitting.length ? t.noEnd : t.noColumn[slot]}</option>
              ) : null}
              {fitting.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        )
      })}
      <div className="db-view-actions">
        <Button
          small
          variant="ghost"
          danger
          disabled={alone}
          onClick={() => void onChange({ op: 'delete', viewId: view.id })}
        >
          <AinaIcon name="trash-bin-minimalistic" />
          {t.delete}
        </Button>
      </div>
    </div>
  )
}
