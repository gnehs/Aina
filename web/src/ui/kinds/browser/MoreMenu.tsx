/** The ⋮ at the end of the toolbar: what there is no button for. */
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuItemIcon,
  MenuItemIndicator,
  MenuSeparator,
  MenuTrigger,
} from '@ui-sdk/react/menu'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  EllipsisVertical,
  Minus,
  Monitor,
  Plus,
  RotateCw,
  Search,
  SquareTerminal,
  Trash2,
  X,
} from 'lucide-react'
import type { RefObject } from 'react'
import { zoomSteps } from '../../../../../server/src/core/browse-view'
import { text } from '../../../text'
import { isMac, shortcutLabel } from './shortcuts'
import type { Tab } from './TabIcon'

const t = text.browser

export const zoomFrom = (zoom: number, way: 'in' | 'out'): number =>
  (way === 'in' ? zoomSteps.find((z) => z > zoom + 0.001) : zoomSteps.findLast((z) => z < zoom - 0.001)) ?? zoom

const lowest = zoomSteps[0]
const highest = Math.max(...zoomSteps)

export type PageActions = {
  readonly back: () => void
  readonly forward: () => void
  readonly reload: () => void
  readonly stop: () => void
  readonly zoom: (zoom: number) => void
  readonly find: () => void
}

export function MoreMenu({
  tab,
  control,
  compact,
  keys,
  canAdd,
  canClear,
  wide,
  toolsOpen,
  trigger,
  page,
  onAdd,
  onTools,
  onWide,
  onClear,
}: {
  tab: Tab | undefined
  /** The page in front is the person's to work. */
  control: boolean
  /** On a phone the buttons beside the address are in here. */
  compact: boolean
  /** There is a keyboard to name the keys of. */
  keys: boolean
  canAdd: boolean
  canClear: boolean
  /** null: the page has no other layout to offer here. */
  wide: boolean | null
  toolsOpen: boolean
  trigger: RefObject<HTMLButtonElement | null>
  page: PageActions
  onAdd: () => void
  onTools: () => void
  onWide: (wide: boolean) => void
  onClear: () => void
}) {
  const m = t.more
  const opened = !!tab?.url
  const key = (k: string) => (keys ? <span className="menu-shortcut">{shortcutLabel(k, isMac())}</span> : null)
  const zoom = tab?.zoom ?? 1
  const nav = [
    { value: 'back', label: t.back, Icon: ArrowLeft, off: !tab?.back, run: page.back },
    { value: 'forward', label: t.forward, Icon: ArrowRight, off: !tab?.forward, run: page.forward },
    tab?.loading
      ? { value: 'stop', label: t.stop, Icon: X, off: false, run: page.stop }
      : { value: 'reload', label: t.reload, Icon: RotateCw, off: !opened, run: page.reload },
  ]
  return (
    <Menu>
      <MenuTrigger ref={trigger} className="aina-icon-button" aria-label={t.more.label} title={t.more.label}>
        <EllipsisVertical size={17} strokeWidth={1.75} aria-hidden="true" />
      </MenuTrigger>
      <MenuContent className="aina-menu browser-more" align="end" sideOffset={4} aria-label={m.label}>
        {compact && control ? (
          <>
            <div className="browser-more-nav">
              {nav.map(({ value, label, Icon, off, run }) => (
                <MenuItem
                  key={value}
                  value={value}
                  label={label}
                  className="aina-menu-item"
                  aria-label={label}
                  disabled={off}
                  onSelect={run}
                >
                  <MenuItemIcon className="aina-menu-icon">
                    <Icon size={18} strokeWidth={1.75} />
                  </MenuItemIcon>
                </MenuItem>
              ))}
            </div>
            <MenuSeparator className="aina-menu-separator" />
          </>
        ) : null}
        {canAdd ? (
          <MenuItem value="new" className="aina-menu-item" onSelect={onAdd}>
            <MenuItemIcon className="aina-menu-icon">
              <Plus size={16} strokeWidth={1.75} />
            </MenuItemIcon>
            {t.newTab}
          </MenuItem>
        ) : null}
        {control && opened && !compact && !tab.app ? (
          <div className="browser-zoom">
            <span className="browser-zoom-label">{m.zoom}</span>
            <MenuItem
              value="zoom-out"
              label={m.zoomOut}
              aria-label={m.zoomOut}
              className="aina-menu-item"
              closeOnSelect={false}
              disabled={zoom <= lowest}
              onSelect={() => page.zoom(zoomFrom(zoom, 'out'))}
            >
              <Minus size={16} strokeWidth={1.75} aria-hidden="true" />
            </MenuItem>
            <MenuItem
              value="zoom-reset"
              label={m.zoomReset}
              aria-label={`${Math.round(zoom * 100)}%，${m.zoomReset}`}
              className="aina-menu-item browser-zoom-now"
              closeOnSelect={false}
              onSelect={() => page.zoom(1)}
            >
              {Math.round(zoom * 100)}%
            </MenuItem>
            <MenuItem
              value="zoom-in"
              label={m.zoomIn}
              aria-label={m.zoomIn}
              className="aina-menu-item"
              closeOnSelect={false}
              disabled={zoom >= highest}
              onSelect={() => page.zoom(zoomFrom(zoom, 'in'))}
            >
              <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
            </MenuItem>
          </div>
        ) : null}
        {control && opened ? (
          <MenuItem value="find" className="aina-menu-item" onSelect={page.find}>
            <MenuItemIcon className="aina-menu-icon">
              <Search size={16} strokeWidth={1.75} />
            </MenuItemIcon>
            {m.find}
            {key('F')}
          </MenuItem>
        ) : null}
        {wide !== null ? (
          <MenuCheckboxItem value="wide" className="aina-menu-item" checked={wide} onCheckedChange={onWide}>
            <MenuItemIcon className="aina-menu-icon">
              <Monitor size={16} strokeWidth={1.75} />
            </MenuItemIcon>
            {m.wide}
            <MenuItemIndicator className="browser-more-check">
              <Check size={16} strokeWidth={2} aria-hidden="true" />
            </MenuItemIndicator>
          </MenuCheckboxItem>
        ) : null}
        {opened ? (
          <MenuItem value="devtools" className="aina-menu-item" onSelect={onTools}>
            <MenuItemIcon className="aina-menu-icon">
              {toolsOpen ? <X size={16} strokeWidth={1.75} /> : <SquareTerminal size={16} strokeWidth={1.75} />}
            </MenuItemIcon>
            {toolsOpen ? t.devtools.close : m.devtools}
            {keys ? <span className="menu-shortcut">F12</span> : null}
          </MenuItem>
        ) : null}
        {canClear ? (
          <>
            <MenuSeparator className="aina-menu-separator" />
            <MenuItem value="clear" className="aina-menu-item" onSelect={onClear}>
              <MenuItemIcon className="aina-menu-icon">
                <Trash2 size={16} strokeWidth={1.75} />
              </MenuItemIcon>
              {m.clear}
            </MenuItem>
          </>
        ) : null}
      </MenuContent>
    </Menu>
  )
}
