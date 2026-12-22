/** The menu of the right button over a page, or of a long press: what a browser offers for what is there. */
import { createMenuController, Menu, MenuContent, MenuItem, MenuItemIcon, MenuSeparator } from '@ui-sdk/react/menu'
import {
  ArrowLeft,
  ArrowRight,
  ClipboardPaste,
  Copy,
  ExternalLink,
  Image,
  Link,
  RotateCw,
  Scissors,
  Search,
  SquareTerminal,
  TextSelect,
} from 'lucide-react'
import { Fragment } from 'react'
import type { Spot } from '../../../../../server/src/browser/protocol'
import { notify } from '../../../state/feedback'
import { text } from '../../../text'
import { copyText } from '../../clipboard'
import { searchFor } from './address'
import type { LiveView } from './live'

const t = text.browser.menu

export const pageMenu = createMenuController<Spot>()

type Item = {
  readonly value: string
  readonly icon: typeof Copy
  readonly label: string
  readonly disabled?: boolean
  readonly run: () => void
}

const isWeb = (url: string) => /^https?:/i.test(url)

export async function copy(what: string | Promise<string>): Promise<boolean> {
  const done = await copyText(what)
  if (done === 'failed') notify(t.copyFailed, { type: 'error' })
  return done === 'copied'
}

function itemsOf(
  spot: Spot,
  live: LiveView,
  open: (url: string, show: boolean) => void,
  inspect: () => void,
): Item[][] {
  const { link, image, selection, editable } = spot
  const words = selection.replace(/\s+/g, ' ').trim()
  const go = (to: 'back' | 'forward' | 'reload') => () => live.send({ type: 'input', input: { type: 'go', to } })
  const paste = async () => {
    try {
      const clip = await navigator.clipboard.readText()
      if (clip) live.send({ type: 'input', input: { type: 'text', text: clip.slice(0, 20_000) } })
    } catch {
      notify(t.pasteByKeys, { type: 'info' })
    }
  }
  const groups: Item[][] = [
    link
      ? [
          ...(isWeb(link)
            ? [{ value: 'open-link', icon: ExternalLink, label: t.openLink, run: () => open(link, false) }]
            : []),
          {
            value: 'copy-link',
            icon: Link,
            label: t.copyLink,
            run: () => void copy(link.replace(/^(mailto|tel):/i, '')),
          },
        ]
      : [],
    image
      ? [
          { value: 'open-image', icon: Image, label: t.openImage, run: () => open(image, false) },
          { value: 'copy-image', icon: Link, label: t.copyImage, run: () => void copy(image) },
        ]
      : [],
    [
      ...(editable && words
        ? [
            {
              value: 'cut',
              icon: Scissors,
              label: t.cut,
              run: () => void copy(selection).then((done) => done && live.press('Backspace', 8)),
            },
          ]
        : []),
      ...(words ? [{ value: 'copy', icon: Copy, label: t.copy, run: () => void copy(selection) }] : []),
      ...(editable
        ? [
            { value: 'paste', icon: ClipboardPaste, label: t.paste, run: () => void paste() },
            { value: 'all', icon: TextSelect, label: t.selectAll, run: () => live.press('a', 65, 2) },
          ]
        : []),
    ],
    words
      ? [
          {
            value: 'search',
            icon: Search,
            label: t.search(words.length > 24 ? `${words.slice(0, 24)}…` : words),
            run: () => open(searchFor(words), true),
          },
        ]
      : [],
  ]
  const tools: Item[] = [{ value: 'inspect', icon: SquareTerminal, label: t.inspect, run: inspect }]
  const full = groups.filter((g) => g.length)
  if (full.length) return [...full, tools]
  return [
    [
      { value: 'back', icon: ArrowLeft, label: t.back, disabled: !spot.back, run: go('back') },
      { value: 'forward', icon: ArrowRight, label: t.forward, disabled: !spot.forward, run: go('forward') },
      { value: 'reload', icon: RotateCw, label: t.reload, run: go('reload') },
    ],
    tools,
  ]
}

export function PageMenu({
  live,
  onOpen,
  onInspect,
  returnTo,
}: {
  live: LiveView
  /** Opens a new tab, and shows it or leaves it behind the current one. */
  onOpen: (url: string, show: boolean) => void
  onInspect: () => void
  returnTo: () => HTMLElement | null
}) {
  const groups = (spot: Spot | undefined) => (spot ? itemsOf(spot, live, onOpen, onInspect) : [])
  return (
    <Menu
      controller={pageMenu}
      onAction={(value) => {
        for (const item of groups(pageMenu.getPayload()).flat()) if (item.value === value) item.run()
      }}
    >
      <MenuContent<Spot> className="menu" align="start" sideOffset={2} finalFocus={returnTo} aria-label={t.label}>
        {(state) =>
          groups(state.payload).map((group, i) => (
            <Fragment key={group[0]?.value}>
              {i ? <MenuSeparator className="menu-separator" /> : null}
              {group.map(({ value, icon: Icon, label, disabled }) => (
                <MenuItem key={value} value={value} className="menu-item" disabled={disabled}>
                  <MenuItemIcon className="menu-icon">
                    <Icon size={16} strokeWidth={1.75} />
                  </MenuItemIcon>
                  {label}
                </MenuItem>
              ))}
            </Fragment>
          ))
        }
      </MenuContent>
    </Menu>
  )
}
