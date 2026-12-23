import { Button } from '@aina/ui'
/** What stands where a page would: a new tab, and a page that did not open. */
import { isComposing } from '@ui-sdk/core'
import { CircleAlert, Search, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import type { Trouble } from '../../../../../server/src/core/browse-view'
import { text } from '../../../text'
import { destination } from './address'
import { hostOf } from './shown-url'

const t = text.browser

export function NewTab({ onGo }: { onGo: (url: string) => void }) {
  const [words, setWords] = useState('')
  return (
    <div className="browser-new">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (words.trim()) onGo(destination(words))
        }}
      >
        <Search size={18} strokeWidth={1.75} aria-hidden="true" />
        <input
          type="text"
          inputMode="url"
          enterKeyHint="go"
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          aria-label={t.addressHint}
          placeholder={t.addressHint}
          value={words}
          onChange={(e) => setWords(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && isComposing(e)) e.preventDefault()
          }}
        />
      </form>
    </div>
  )
}

export function ErrorPage({ trouble, onRetry }: { trouble: Trouble; onRetry: (() => void) | null }) {
  const { title, body } = t.trouble[trouble.kind]
  const Icon = trouble.kind === 'certificate' ? TriangleAlert : CircleAlert
  const host = hostOf(trouble.url)
  return (
    <div className="browser-trouble" role="status">
      <Icon size={40} strokeWidth={1.25} aria-hidden="true" />
      <h2>{title}</h2>
      {host ? <p className="browser-trouble-host">{host}</p> : null}
      <p>{body}</p>
      {onRetry ? (
        <Button variant="primary" onClick={onRetry}>
          {t.retry}
        </Button>
      ) : null}
      {trouble.code ? <p className="browser-trouble-code">{trouble.code}</p> : null}
    </div>
  )
}
