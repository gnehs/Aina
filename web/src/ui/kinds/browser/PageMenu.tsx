/** The menu of the right button over a page, or of a long press: what a browser offers for what is there. */
import { AinaIcon } from '@aina/ui'
import { createMenuController, Menu, MenuContent, MenuItem, MenuItemIcon, MenuSeparator } from '@ui-sdk/react/menu'
import { Fragment, type ReactNode } from 'react'
import type { Spot } from '../../../../../server/src/browser/protocol'
import { notify } from '../../../state/feedback'
import { text } from '../../../text'
import { copyText, readText } from '../../clipboard'
import { SearchIcon } from '../../parts'
import { searchFor } from './address'
import type { LiveView } from './live'

const t = text.browser.menu

export const pageMenu = createMenuController<Spot>()

type Item = {
  readonly value: string
  readonly icon: ReactNode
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
  const go = (to: 'back' | 'forward' | 'reload') => () => live.go(to)
  const paste = async () => {
    const clip = await readText()
    if (clip === null) notify(t.pasteByKeys, { type: 'info' })
    else if (clip) live.send({ type: 'input', input: { type: 'text', text: clip.slice(0, 20_000) } })
  }
  const groups: Item[][] = [
    link
      ? [
          ...(isWeb(link)
            ? [
                {
                  value: 'open-link',
                  icon: <AinaIcon name="arrow-right-up" />,
                  label: t.openLink,
                  run: () => open(link, false),
                },
              ]
            : []),
          {
            value: 'copy-link',
            icon: <AinaIcon name="link" />,
            label: t.copyLink,
            run: () => void copy(link.replace(/^(mailto|tel):/i, '')),
          },
        ]
      : [],
    image
      ? [
          { value: 'open-image', icon: <AinaIcon name="gallery" />, label: t.openImage, run: () => open(image, false) },
          { value: 'copy-image', icon: <AinaIcon name="link" />, label: t.copyImage, run: () => void copy(image) },
        ]
      : [],
    [
      ...(editable && words
        ? [
            {
              value: 'cut',
              icon: <AinaIcon name="scissors" />,
              label: t.cut,
              run: () => void copy(selection).then((done) => done && live.press('Backspace', 8)),
            },
          ]
        : []),
      ...(words
        ? [{ value: 'copy', icon: <AinaIcon name="copy" />, label: t.copy, run: () => void copy(selection) }]
        : []),
      ...(editable
        ? [
            { value: 'paste', icon: <AinaIcon name="clipboard-paste" />, label: t.paste, run: () => void paste() },
            {
              value: 'all',
              icon: <AinaIcon name="text-selection" />,
              label: t.selectAll,
              run: () => live.press('a', 65, 2),
            },
          ]
        : []),
    ],
    words
      ? [
          {
            value: 'search',
            icon: <SearchIcon />,
            label: t.search(words.length > 24 ? `${words.slice(0, 24)}…` : words),
            run: () => open(searchFor(words), true),
          },
        ]
      : [],
  ]
  const tools: Item[] = [{ value: 'inspect', icon: <AinaIcon name="code-square" />, label: t.inspect, run: inspect }]
  const full = groups.filter((g) => g.length)
  if (full.length) return [...full, tools]
  return [
    [
      { value: 'back', icon: <AinaIcon name="arrow-left" />, label: t.back, disabled: !spot.back, run: go('back') },
      {
        value: 'forward',
        icon: <AinaIcon name="arrow-right" />,
        label: t.forward,
        disabled: !spot.forward,
        run: go('forward'),
      },
      { value: 'reload', icon: <AinaIcon name="restart" />, label: t.reload, run: go('reload') },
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
      <MenuContent<Spot> className="aina-menu" align="start" sideOffset={2} finalFocus={returnTo} aria-label={t.label}>
        {(state) =>
          groups(state.payload).map((group, i) => (
            <Fragment key={group[0]?.value}>
              {i ? <MenuSeparator className="aina-menu-separator" /> : null}
              {group.map(({ value, icon, label, disabled }) => (
                <MenuItem key={value} value={value} className="aina-menu-item" disabled={disabled}>
                  <MenuItemIcon className="aina-menu-icon">{icon}</MenuItemIcon>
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
