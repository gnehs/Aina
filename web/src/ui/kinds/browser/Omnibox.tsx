/** The address, short while it is only read and whole while it is worked on. */

import { AinaIcon } from '@aina/ui'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@ui-sdk/react/popover'
import { type RefObject, useRef, useState } from 'react'
import type { ProjectId } from '../../../domain'
import { text } from '../../../text'
import { SearchIcon } from '../../parts'
import { Spin } from '../Spin'
import { AddressField } from './AddressField'
import { destination } from './address'
import type { Open } from './History'
import { hostOf, shownUrl } from './shown-url'
import type { Tab } from './TabIcon'

const t = text.browser

export function Omnibox({
  projectId,
  tab,
  editable,
  fresh,
  spins,
  input,
  onGo,
  onOpen,
  onReload,
  onLeave,
}: {
  projectId: ProjectId
  tab: Tab | undefined
  editable: boolean
  /** The person just opened this tab, and types an address next. */
  fresh: boolean
  /** Nothing else on the screen shows that the page is loading. */
  spins: boolean
  input: RefObject<HTMLInputElement | null>
  /** Answers whether it is on its way there. */
  onGo: (url: string) => Promise<boolean>
  /** To one of the pages offered. */
  onOpen: Open
  onReload: () => void
  /** Back to the page. */
  onLeave: () => void
}) {
  const url = tab?.url ?? ''
  /** What the person has written over the address. null: nothing. */
  const [draft, setDraft] = useState<string | null>(null)
  const [focused, setFocused] = useState(false)
  const [seen, setSeen] = useState(url)
  if (url !== seen) {
    setSeen(url)
    if (!focused) setDraft(null)
  }
  const wasFocused = useRef(false)
  const [box, setBox] = useState<HTMLFormElement | null>(null)
  const shown = shownUrl(url)
  const short = !focused && draft === null && url !== ''

  const submit = async () => {
    const typed = draft?.trim()
    if (!editable || typed === '') return
    if (typed === undefined) {
      if (url) onReload()
      onLeave()
      return
    }
    onLeave()
    if (await onGo(destination(typed))) setDraft(null)
  }
  return (
    <form
      ref={setBox}
      className="browser-omnibox"
      data-short={short || undefined}
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      {spins && tab?.loading ? (
        <span className="browser-omni-icon">
          <Spin className="browser-spin" />
        </span>
      ) : draft !== null || !tab || !url ? (
        <span className="browser-omni-icon">
          <SearchIcon />
        </span>
      ) : (
        <SiteInfo tab={tab} connection={connectionOf(tab)} />
      )}
      <div className="browser-omni-text">
        <AddressField
          projectId={projectId}
          box={box}
          value={draft ?? url}
          readOnly={!editable}
          onType={setDraft}
          onOpen={(to, here) => {
            onOpen(to, here)
            if (here) setDraft(null)
          }}
          ref={input}
          aria-label={t.address}
          placeholder={t.addressHint}
          autoFocus={fresh}
          onFocus={(e) => {
            setFocused(true)
            e.currentTarget.select()
          }}
          onBlur={() => setFocused(false)}
          onPointerDown={(e) => {
            wasFocused.current = document.activeElement === e.currentTarget
          }}
          onPointerUp={(e) => {
            // The press puts a caret where it landed; the first one selects everything, unless it dragged.
            const el = e.currentTarget
            if (!wasFocused.current && el.selectionStart === el.selectionEnd) el.select()
          }}
          onEscape={(e) => {
            e.preventDefault()
            if (draft === null) return onLeave()
            setDraft(null)
            const el = e.currentTarget
            requestAnimationFrame(() => el.select())
          }}
        />
        {short ? (
          <span className="browser-omni-short" aria-hidden="true">
            <span className="browser-omni-host">
              <span>{shown.host}</span>
            </span>
            <span className="browser-omni-rest">{shown.rest}</span>
          </span>
        ) : null}
      </div>
    </form>
  )
}

type Connection = 'secure' | 'open' | 'none' | 'app'
function connectionOf(tab: Tab): Connection {
  if (tab.app) return 'app'
  if (tab.trouble) return tab.trouble.kind === 'certificate' ? 'open' : 'none'
  return shownUrl(tab.url).connection
}

function SiteInfo({ tab, connection }: { tab: Tab; connection: Connection }) {
  const s = t.site
  const [title, body] = {
    secure: [s.secure, s.secureBody],
    open: [s.open, s.openBody],
    none: [s.none, ''],
    app: [s.app, s.appBody],
  }[connection]
  return (
    <Popover>
      <PopoverTrigger className="browser-site" data-connection={connection} aria-label={s.label} title={s.label}>
        <AinaIcon
          name={connection === 'open' ? 'danger-triangle' : connection === 'app' ? 'window-frame' : 'tuning-2'}
          width={16}
          height={16}
        />
        {connection === 'open' ? <span>{s.notSecure}</span> : null}
      </PopoverTrigger>
      <PopoverContent className="aina-popover browser-site-info" side="bottom" align="start" sideOffset={8}>
        {hostOf(tab.url) && connection !== 'app' ? <p className="browser-site-host">{hostOf(tab.url)}</p> : null}
        <div className="browser-site-fact" data-connection={connection}>
          <AinaIcon
            name={
              connection === 'open'
                ? 'danger-triangle'
                : connection === 'app'
                  ? 'window-frame'
                  : connection === 'secure'
                    ? 'lock-keyhole-minimalistic'
                    : 'global'
            }
            width={16}
            height={16}
          />
          <div>
            <PopoverTitle className="browser-site-title">{title}</PopoverTitle>
            {body ? <p className="muted">{body}</p> : null}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
