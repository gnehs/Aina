/**
 * Where an address is typed, at the top and on a new tab, with the pages the person has been to and the
 * sites they added offered under it (docs/decisions/77-browser-places.md). Enter goes to what was typed;
 * only an arrow or a press picks one of them.
 */
import { noAutofill } from '@aina/ui/no-autofill'
import { isComposing } from '@ui-sdk/core'
import {
  Autocomplete,
  AutocompleteContent,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  createAutocompleteController,
} from '@ui-sdk/react/autocomplete'
import { type ComponentProps, type KeyboardEvent, useRef, useState } from 'react'
import type { Suggestion } from '../../../../../server/src/browser/protocol'
import { api } from '../../../api/client'
import type { ProjectId } from '../../../domain'
import { text } from '../../../text'
import { type Open, opening, SiteImage } from './History'
import { shownUrl } from './shown-url'
import './places.css'

/** As much as the server takes. */
const longest = 200

type Props = Omit<ComponentProps<typeof AutocompleteInput>, 'value' | 'readOnly'> & {
  projectId: ProjectId
  /** The list is under this, and as wide. */
  box: HTMLElement | null
  value: string
  readOnly?: boolean
  /** Nothing is offered. */
  quiet?: boolean
  onType: (words: string) => void
  onOpen: Open
  /** Esc while there is no list. */
  onEscape?: (e: KeyboardEvent<HTMLInputElement>) => void
}

export function AddressField({
  projectId,
  box,
  value,
  readOnly = false,
  quiet = false,
  onType,
  onOpen,
  onEscape,
  onBlur,
  ...input
}: Props) {
  const [items, setItems] = useState<readonly Suggestion[]>([])
  const [wanted, setWanted] = useState(false)
  const shown = wanted && items.length > 0
  const [list] = useState(createAutocompleteController)
  /** Only the answer to what was asked last counts. */
  const asked = useRef(0)
  /** The mouse resting on a row is no choice for Enter. */
  const pointed = useRef(false)

  const drop = () => {
    asked.current++
    setWanted(false)
    setItems([])
  }
  const ask = (typed: string) => {
    const mine = ++asked.current
    if (quiet || !typed.trim() || typed.length > longest) return setItems([])
    // With no answer there is no list, and Enter goes there all the same.
    const answered = (found: readonly Suggestion[]) => {
      if (mine === asked.current) setItems(found)
    }
    api.call('browser.suggest', { projectId, typed }).then(
      (r) => answered(r.items),
      () => answered([]),
    )
  }
  const choose: Open = (url, here) => {
    drop()
    onOpen(url, here)
  }

  return (
    <Autocomplete
      controller={list}
      value={value}
      readOnly={readOnly}
      filter={false}
      open={shown}
      onOpenChange={setWanted}
      onHighlight={(_, details) => {
        pointed.current = details.event?.type === 'pointermove'
      }}
      onValueChange={(typed, details) => {
        onType(typed)
        // Half-spelled words of an input method are not asked about: the list stays as it was.
        if (details.reason !== 'input-change' || details.composing) return
        // Typing on takes back a row picked with the arrows.
        list.highlight(null)
        ask(typed)
      }}
    >
      <AutocompleteInput
        {...input}
        type="text"
        inputMode="url"
        enterKeyHint="go"
        autoCapitalize="off"
        {...noAutofill}
        autoCorrect="off"
        spellCheck={false}
        onBlur={(e) => {
          // A list that shows closes itself, after a finger's press on it has landed.
          if (!shown) setWanted(false)
          onBlur?.(e)
        }}
        // Before the list hears the key.
        onKeyDownCapture={(e) => {
          if (isComposing(e)) {
            if (e.key === 'Enter') e.preventDefault()
            return
          }
          if (e.key === 'Escape') {
            if (shown) return
            drop()
            onEscape?.(e)
          } else if (e.key === 'Enter') {
            const at = shown ? list.getHighlighted() : null
            if (at !== null && !pointed.current) {
              e.preventDefault()
              choose(at, !(e.metaKey || e.ctrlKey))
              return
            }
            if (at !== null) list.highlight(null)
            drop()
          }
        }}
      />
      <AutocompleteContent className="aina-menu browser-suggest" anchor={box} align="start" sideOffset={6}>
        <AutocompleteList aria-label={text.browser.suggestions}>
          {items.map(({ url, title, icon }) => {
            const { host, rest } = shownUrl(url)
            const press = opening(url, choose)
            return (
              <AutocompleteItem
                key={url}
                value={url}
                className="aina-menu-item browser-suggest-item"
                {...press}
                // Or the list writes the address into the field and does no more.
                onClick={(e) => {
                  e.preventDefault()
                  press.onClick(e)
                }}
              >
                <SiteImage projectId={projectId} icon={icon} />
                <span className="browser-history-title">{title || host}</span>
                <span className="browser-history-url">{host + rest}</span>
              </AutocompleteItem>
            )
          })}
        </AutocompleteList>
      </AutocompleteContent>
    </Autocomplete>
  )
}
