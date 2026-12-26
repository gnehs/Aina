/** The ⋮ at the end of the toolbar: what there is no button for. */
import { AinaIcon } from '@aina/ui'
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuItemIcon,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from '@ui-sdk/react/menu'
import type { RefObject } from 'react'
import { zoomSteps } from '../../../../../server/src/core/browse-view'
import { type PaceChoice, paceChoices } from '../../../../../server/src/core/pace'
import { text } from '../../../text'
import { SearchIcon } from '../../parts'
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

/** How sharp and how often the pictures of the page are, on this device. */
export type Pictures = {
  readonly choice: PaceChoice
  readonly pace: { readonly light: boolean; readonly own: boolean } | null
  readonly onChoose: (choice: PaceChoice) => void
}

export function MoreMenu({
  pictures,
  tab,
  control,
  compact,
  keys,
  canAdd,
  canClear,
  wide,
  toolsOpen,
  onHistory,
  trigger,
  page,
  onAdd,
  onTools,
  onWide,
  onClear,
}: {
  pictures: Pictures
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
  /** null: there is nobody's history to look at here. */
  onHistory: (() => void) | null
  onTools: () => void
  onWide: (wide: boolean) => void
  onClear: () => void
}) {
  const m = t.more
  const opened = !!tab?.url
  const key = (k: string) => (keys ? <span className="menu-shortcut">{shortcutLabel(k, isMac())}</span> : null)
  const zoom = tab?.zoom ?? 1
  const nav = [
    { value: 'back', label: t.back, icon: <AinaIcon name="arrow-left" />, off: !tab?.back, run: page.back },
    {
      value: 'forward',
      label: t.forward,
      icon: <AinaIcon name="arrow-right" />,
      off: !tab?.forward,
      run: page.forward,
    },
    tab?.loading
      ? { value: 'stop', label: t.stop, icon: <AinaIcon name="close" />, off: false, run: page.stop }
      : { value: 'reload', label: t.reload, icon: <AinaIcon name="restart" />, off: !opened, run: page.reload },
  ]
  return (
    <Menu>
      <MenuTrigger ref={trigger} className="aina-icon-button" aria-label={t.more.label} title={t.more.label}>
        <AinaIcon name="menu-dots-vertical" />
      </MenuTrigger>
      <MenuContent className="aina-menu browser-more" align="end" sideOffset={4} aria-label={m.label}>
        {compact && control ? (
          <>
            <div className="browser-more-nav">
              {nav.map(({ value, label, icon, off, run }) => (
                <MenuItem
                  key={value}
                  value={value}
                  label={label}
                  className="aina-menu-item"
                  aria-label={label}
                  disabled={off}
                  onSelect={run}
                >
                  <MenuItemIcon className="aina-menu-icon">{icon}</MenuItemIcon>
                </MenuItem>
              ))}
            </div>
            <MenuSeparator className="aina-menu-separator" />
          </>
        ) : null}
        {canAdd ? (
          <MenuItem value="new" className="aina-menu-item" onSelect={onAdd}>
            <MenuItemIcon className="aina-menu-icon">
              <AinaIcon name="add" />
            </MenuItemIcon>
            {t.newTab}
          </MenuItem>
        ) : null}
        {onHistory ? (
          <MenuItem value="history" className="aina-menu-item" onSelect={onHistory}>
            <MenuItemIcon className="aina-menu-icon">
              <AinaIcon name="history" />
            </MenuItemIcon>
            {t.history.title}
            {keys ? <span className="menu-shortcut">{shortcutLabel(isMac() ? 'Y' : 'H', isMac())}</span> : null}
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
              <AinaIcon name="minus" />
            </MenuItem>
            <MenuItem
              value="zoom-reset"
              label={m.zoomReset}
              aria-label={text.joins.details([`${Math.round(zoom * 100)}%`, m.zoomReset])}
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
              <AinaIcon name="add" />
            </MenuItem>
          </div>
        ) : null}
        {control && opened ? (
          <MenuItem value="find" className="aina-menu-item" onSelect={page.find}>
            <MenuItemIcon className="aina-menu-icon">
              <SearchIcon />
            </MenuItemIcon>
            {m.find}
            {key('F')}
          </MenuItem>
        ) : null}
        {wide !== null ? (
          <MenuCheckboxItem value="wide" className="aina-menu-item" checked={wide} onCheckedChange={onWide}>
            <MenuItemIcon className="aina-menu-icon">
              <AinaIcon name="monitor" />
            </MenuItemIcon>
            {m.wide}
            <MenuItemIndicator className="browser-more-check">
              <AinaIcon name="check" width={16} height={16} />
            </MenuItemIndicator>
          </MenuCheckboxItem>
        ) : null}
        {opened ? (
          <MenuItem value="devtools" className="aina-menu-item" onSelect={onTools}>
            <MenuItemIcon className="aina-menu-icon">
              <AinaIcon name={toolsOpen ? 'close' : 'code-square'} />
            </MenuItemIcon>
            {toolsOpen ? t.devtools.close : m.devtools}
            {keys ? <span className="menu-shortcut">F12</span> : null}
          </MenuItem>
        ) : null}
        {opened ? <PictureChoice {...pictures} /> : null}
        {canClear ? (
          <>
            <MenuSeparator className="aina-menu-separator" />
            <MenuItem value="clear" className="aina-menu-item" onSelect={onClear}>
              <MenuItemIcon className="aina-menu-icon">
                <AinaIcon name="trash-bin-minimalistic" />
              </MenuItemIcon>
              {m.clear}
            </MenuItem>
          </>
        ) : null}
      </MenuContent>
    </Menu>
  )
}

function PictureChoice({ choice, pace, onChoose }: Pictures) {
  const p = t.pictures
  const now = !pace?.light ? null : pace.own ? (choice === 'auto' ? p.lowered : null) : p.loweredElsewhere
  return (
    <>
      <MenuSeparator className="aina-menu-separator" />
      <MenuRadioGroup
        value={choice}
        onValueChange={(value) => onChoose(paceChoices.find((x) => x === value) ?? 'auto')}
        aria-label={p.label}
      >
        <p className="browser-pictures-label" aria-hidden="true">
          {p.label}
        </p>
        {paceChoices.map((x) => (
          <MenuRadioItem key={x} value={x} className="aina-menu-item">
            <span className="browser-no-icon" />
            {p[x]}
            <MenuItemIndicator className="browser-more-check">
              <AinaIcon name="check" width={16} height={16} />
            </MenuItemIndicator>
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
      {now ? <p className="browser-pictures-now">{now}</p> : null}
    </>
  )
}
