/** The views of a database: going from one to another, adding one, and what each is called and laid out by. */
import { Menu, MenuContent, MenuGroup, MenuGroupLabel, MenuItem, MenuSeparator, MenuTrigger } from '@ui-sdk/react/menu'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@ui-sdk/react/popover'
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  ChartNoAxesGantt,
  LayoutGrid,
  type LucideIcon,
  Plus,
  Settings2,
  Table,
  Trash2,
} from 'lucide-react'
import { type KeyboardEvent, useEffect, useId, useRef } from 'react'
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
import { iconOfKind } from '../../icons'
import type { ViewChange, ViewPatch } from './session'
import { keepComposing } from './values'

const t = text.database.views
const icons: Record<ViewType, LucideIcon> = {
  table: Table,
  calendar: CalendarDays,
  timeline: ChartNoAxesGantt,
  gallery: LayoutGrid,
}
const DatabaseIcon = iconOfKind('database')
const NEW_DATABASE = 'database'

function freeName(type: ViewType, views: readonly View[]): string {
  const taken = new Set(views.map((v) => v.name))
  const base = t.newName(t.types[type])
  // The view a database starts with is named for its type alone, so the next of that type is the second.
  for (let n = views.some((v) => v.type === type) ? 2 : 1; ; n++) {
    const name = n === 1 ? base : `${base} ${n}`
    if (!taken.has(name)) return name
  }
}

export function ViewTabs({
  views,
  current,
  columns,
  config,
  editable,
  panelId,
  onSelect,
  onChange,
  onView,
  onNewDatabase,
}: {
  views: readonly View[]
  current: string
  columns: readonly Column[]
  /** Of the current view, with what was just changed in it. */
  config: ViewConfig
  editable: boolean
  /** The element that shows the current view. */
  panelId: string
  onSelect: (viewId: string) => void
  onChange: (change: ViewChange) => void
  onView: (patch: ViewPatch) => void
  /** Makes another database beside this one, for who wants other rows and not another view of these. */
  onNewDatabase: () => void
}) {
  const list = useRef<HTMLDivElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the tab to show is the one that is current now
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [current, views])
  const view = views.find((v) => v.id === current)
  if (!view || (!editable && views.length === 1)) return null
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const tabs = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')]
    const at = tabs.indexOf(document.activeElement as HTMLElement)
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: tabs.length - 1 }[e.key]
    if (to === undefined || at === -1) return
    e.preventDefault()
    tabs[(to + tabs.length) % tabs.length]?.focus()
  }
  return (
    <div className="db-views">
      <div className="db-tabs" role="tablist" aria-label={t.label} ref={list} onKeyDown={onKeyDown}>
        {views.map((v) => {
          const Icon = icons[v.type]
          return (
            <button
              key={v.id}
              type="button"
              role="tab"
              className="db-tab"
              aria-selected={v.id === current}
              aria-controls={v.id === current ? panelId : undefined}
              tabIndex={v.id === current ? 0 : -1}
              onClick={() => onSelect(v.id)}
            >
              <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>{v.name}</span>
            </button>
          )
        })}
      </div>
      {editable ? (
        <>
          <Popover presentation="auto">
            <PopoverTrigger className="icon-button" aria-label={t.settings(view.name)}>
              <Settings2 size={16} strokeWidth={1.75} aria-hidden="true" />
            </PopoverTrigger>
            <PopoverContent className="popover db-popover" align="start" sideOffset={6}>
              <PopoverTitle className="popover-title">{t.settings(view.name)}</PopoverTitle>
              <ViewSettings
                key={view.id}
                view={view}
                views={views}
                columns={columns}
                config={config}
                onChange={onChange}
                onView={onView}
              />
            </PopoverContent>
          </Popover>
          <Menu
            presentation="auto"
            onAction={(value) => {
              if (value === NEW_DATABASE) onNewDatabase()
              const type = viewTypes.find((x) => x === value)
              if (type) onChange({ op: 'add', name: freeName(type, views), type })
            }}
          >
            <MenuTrigger className="icon-button" aria-label={t.add}>
              <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
            </MenuTrigger>
            <MenuContent className="menu" align="start" sideOffset={6} aria-label={t.add}>
              <MenuGroup>
                <MenuGroupLabel className="menu-label">{t.addHint}</MenuGroupLabel>
                {viewTypes.map((type) => {
                  const Icon = icons[type]
                  return (
                    <MenuItem key={type} value={type} className="menu-item" disabled={views.length >= limits.views}>
                      <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
                      {t.types[type]}
                    </MenuItem>
                  )
                })}
              </MenuGroup>
              <MenuSeparator className="menu-separator" />
              <MenuItem value={NEW_DATABASE} className="menu-item">
                <DatabaseIcon size={16} strokeWidth={1.75} aria-hidden="true" />
                {t.newDatabase}
              </MenuItem>
            </MenuContent>
          </Menu>
        </>
      ) : null}
    </div>
  )
}

function ViewSettings({
  view,
  views,
  columns,
  config,
  onChange,
  onView,
}: Pick<Parameters<typeof ViewTabs>[0], 'views' | 'columns' | 'config' | 'onChange' | 'onView'> & { view: View }) {
  const id = useId()
  const at = views.indexOf(view)
  const rename = (words: string) => {
    const name = words.trim()
    if (name && name !== view.name) onChange({ op: 'rename', viewId: view.id, name })
  }
  const move = (after: string | null) => onChange({ op: 'move', viewId: view.id, after })
  return (
    <div className="db-panel">
      <div className="db-field">
        <label className="field-label" htmlFor={id}>
          {t.name}
        </label>
        <input
          id={id}
          className="input"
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
            <label className="field-label" htmlFor={`${id}-${slot}`}>
              {slot === 'date' && view.type === 'timeline' ? t.start : t.slots[slot]}
            </label>
            <select
              id={`${id}-${slot}`}
              className="input select"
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
        <button
          type="button"
          className="button small"
          disabled={at === 0}
          onClick={() => move(views[at - 2]?.id ?? null)}
        >
          <ArrowLeft size={16} strokeWidth={1.75} aria-hidden="true" />
          {t.left}
        </button>
        <button
          type="button"
          className="button small"
          disabled={at === views.length - 1}
          onClick={() => move(views[at + 1]?.id ?? null)}
        >
          <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" />
          {t.right}
        </button>
        <button
          type="button"
          className="button small db-remove"
          disabled={views.length === 1}
          onClick={() => onChange({ op: 'delete', viewId: view.id })}
        >
          <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
          {t.delete}
        </button>
      </div>
    </div>
  )
}
