/** The views of a table: going from one to another, adding one, and what each is called and laid out by. */
import {
  Menu,
  MenuContent,
  MenuItemIcon,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from '@ui-sdk/react/menu'
import { createPopoverController, Popover, PopoverContent, PopoverTitle } from '@ui-sdk/react/popover'
import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  ChartNoAxesGantt,
  Check,
  ChevronDown,
  ChevronRight,
  LayoutGrid,
  type LucideIcon,
  Plus,
  Settings2,
  Table,
  Trash2,
} from 'lucide-react'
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
import { keepComposing } from './values'

const t = text.database.views
const icons: Record<ViewType, LucideIcon> = {
  table: Table,
  calendar: CalendarDays,
  timeline: ChartNoAxesGantt,
  gallery: LayoutGrid,
}
const SETTINGS = 'settings'
const ADD = 'add:'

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
  onChange: (change: ViewChange) => void
  onView: (patch: ViewPatch) => void
}

/** One button, so the views of a table are not taken for more tables beside it. */
export function ViewMenu({ views, current, columns, config, editable, onSelect, onChange, onView }: Props) {
  const [settings] = useState(() => createPopoverController())
  const trigger = useRef<HTMLButtonElement>(null)
  const view = views.find((v) => v.id === current)
  if (!view || (!editable && views.length === 1)) return null
  const Icon = icons[view.type]
  return (
    <div className="db-views">
      <Menu
        presentation="auto"
        onAction={(value) => {
          if (value === SETTINGS) return void settings.open({ anchor: trigger.current ?? undefined })
          const type = viewTypes.find((x) => `${ADD}${x}` === value)
          if (type) onChange({ op: 'add', name: freeName(type, views), type })
        }}
      >
        <MenuTrigger ref={trigger} className="button small ghost db-view" aria-label={t.current(view.name)}>
          <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
          <span className="db-view-name">{view.name}</span>
          <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
        </MenuTrigger>
        <MenuContent className="menu" align="start" sideOffset={6} aria-label={t.label}>
          <MenuRadioGroup value={current} onValueChange={(id) => onSelect(String(id))}>
            {views.map((v) => {
              const Icon = icons[v.type]
              return (
                <MenuRadioItem key={v.id} value={v.id} className="menu-item" closeOnSelect>
                  <span className="menu-icon">
                    <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
                  </span>
                  <span className="db-view-name">{v.name}</span>
                  <MenuItemIndicator className="db-view-on">
                    <Check size={16} strokeWidth={1.75} />
                  </MenuItemIndicator>
                </MenuRadioItem>
              )
            })}
          </MenuRadioGroup>
          {editable ? (
            <>
              <MenuSeparator className="menu-separator" />
              <Item value={SETTINGS} icon={Settings2}>
                {t.settingsItem}
              </Item>
              <MenuSub>
                <MenuSubTrigger className="menu-item" disabled={views.length >= limits.views}>
                  <MenuItemIcon className="menu-icon">
                    <Plus size={16} strokeWidth={1.75} />
                  </MenuItemIcon>
                  {t.add}
                  <ChevronRight className="menu-sub-chevron" size={14} aria-hidden="true" />
                </MenuSubTrigger>
                <MenuSubContent className="menu" aria-label={t.add}>
                  <p className="menu-label db-menu-note">{t.addHint}</p>
                  {viewTypes.map((type) => (
                    <Item key={type} value={`${ADD}${type}`} icon={icons[type]}>
                      {t.types[type]}
                    </Item>
                  ))}
                </MenuSubContent>
              </MenuSub>
            </>
          ) : null}
        </MenuContent>
      </Menu>
      <Popover controller={settings} presentation="auto">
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
}: Pick<Props, 'views' | 'columns' | 'config' | 'onChange' | 'onView'> & { view: View }) {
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
          <ArrowUp size={16} strokeWidth={1.75} aria-hidden="true" />
          {t.up}
        </button>
        <button
          type="button"
          className="button small"
          disabled={at === views.length - 1}
          onClick={() => move(views[at + 1]?.id ?? null)}
        >
          <ArrowDown size={16} strokeWidth={1.75} aria-hidden="true" />
          {t.down}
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
