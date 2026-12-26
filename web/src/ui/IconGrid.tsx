import { noAutofill } from '@aina/ui/no-autofill'
import './icon-grid.css'
import { isComposing } from '@ui-sdk/core'
import { type KeyboardEvent, useDeferredValue, useMemo, useRef, useState } from 'react'
import { icons, isIcon, searchIcons } from '../../../server/src/core/icons'
import { text } from '../text'
import type { IconGridProps } from './IconPicker'
import { SolarIcon } from './icons'

type Group = { readonly id: string; readonly label: string; readonly names: readonly string[] }

const common = `home star heart bookmark flag bolt lightbulb rocket calendar clock-circle map-point plane suitcase globe
  camera gallery music-note book notebook pen palette chart-square wallet-money cart-large cup-hot chef-hat sun
  leaf cat gift users-group-rounded chat-round`
  .split(/\s+/)
  .filter(isIcon)

/** Arrows and buttons, which are most of the set, come last. */
const groups: readonly Group[] = [
  { id: 'common', label: text.icons.common, names: common },
  ...Object.entries(text.icons.categories).map(([id, label]) => ({
    id,
    label,
    names: icons.filter((i) => i.category === id).map((i) => i.name),
  })),
]

/** An icon can be in two groups, so its name alone does not say which cell has the focus. */
const cellOf = (group: Group, name: string) => `${group.id}/${name}`

const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as const

/** The closest icon in the direction pressed, by where things are: groups end in rows of any length. */
function neighbour(from: HTMLElement, all: readonly HTMLElement[], [dx, dy]: readonly [number, number]) {
  if (dx) return all[all.indexOf(from) + dx]
  const at = from.getBoundingClientRect()
  let best: { el: HTMLElement; off: number } | undefined
  for (const el of all) {
    const r = el.getBoundingClientRect()
    const gap = dy > 0 ? r.top - at.bottom : at.top - r.bottom
    if (gap < -1) continue
    const off = gap * 4 + Math.abs(r.left - at.left)
    if (!best || off < best.off) best = { el, off }
  }
  return best?.el
}

export default function IconGrid({ chosen, onPick }: IconGridProps) {
  const [query, setQuery] = useState('')
  const sought = useDeferredValue(query)
  const list = useRef<HTMLDivElement>(null)
  const shown = useMemo<readonly Group[]>(
    () =>
      sought.trim()
        ? [{ id: 'found', label: text.icons.found, names: searchIcons(sought).map((i) => i.name) }]
        : groups,
    [sought],
  )
  const all = shown.flatMap((g) => g.names.map((name) => cellOf(g, name)))
  const [focused, setFocused] = useState<string | null>(null)
  const atChosen = chosen === null ? undefined : all.find((cell) => cell.endsWith(`/${chosen}`))
  const stop = focused !== null && all.includes(focused) ? focused : (atChosen ?? all[0])

  const options = () => [...(list.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])]
  const focusOn = (el: HTMLElement) => {
    el.focus({ preventScroll: true })
    el.scrollIntoView({ block: 'nearest' })
  }
  const onListKey = (e: KeyboardEvent) => {
    const step = arrows[e.key as keyof typeof arrows]
    if (!step || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    const next = neighbour(e.target as HTMLElement, options(), step)
    if (!next) return
    e.preventDefault()
    focusOn(next)
  }
  const onSearchKey = (e: KeyboardEvent) => {
    if (isComposing(e)) return
    if (e.key === 'Enter' && query.trim()) {
      // Picking gives the focus back to the button that opened this, and the same Enter would press it.
      e.preventDefault()
      const first = searchIcons(query)[0]
      if (first) onPick(first.name)
    } else if (e.key === 'ArrowDown') {
      const first = options()[0]
      if (!first) return
      e.preventDefault()
      focusOn(first)
    }
  }

  return (
    <>
      <input
        type="search"
        className="aina-input"
        aria-label={text.icons.search}
        placeholder={text.icons.search}
        value={query}
        {...noAutofill}
        onChange={(e) => {
          setQuery(e.target.value)
          list.current?.scrollTo(0, 0)
        }}
        onKeyDown={onSearchKey}
      />
      <div className="icon-grid" role="listbox" aria-label={text.icons.label} ref={list} onKeyDown={onListKey}>
        {all.length ? null : <p className="muted">{text.icons.none}</p>}
        {shown.map((g) =>
          g.names.length ? (
            // biome-ignore lint/a11y/useSemanticElements: a fieldset may not hold options
            <div key={g.id} className="icon-group" role="group" aria-label={g.label}>
              <div className="icon-group-label" aria-hidden="true">
                {g.label}
              </div>
              {g.names.map((name) => (
                <button
                  key={name}
                  type="button"
                  role="option"
                  className="icon-cell"
                  title={name}
                  aria-label={name}
                  aria-selected={name === chosen}
                  tabIndex={cellOf(g, name) === stop ? 0 : -1}
                  onFocus={() => setFocused(cellOf(g, name))}
                  onClick={() => onPick(name)}
                >
                  <SolarIcon name={name} size={20} />
                </button>
              ))}
            </div>
          ) : null,
        )}
      </div>
      <button type="button" className="link-button icon-reset" disabled={chosen === null} onClick={() => onPick(null)}>
        {text.icons.reset}
      </button>
    </>
  )
}
