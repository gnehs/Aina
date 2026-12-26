import { AinaIcon, Button } from '@aina/ui'
import { noAutofill } from '@aina/ui/no-autofill'
/** What stands where a page would: a new tab, and a page that did not open. */
import { isComposing } from '@ui-sdk/core'
import { type ReactNode, useState } from 'react'
import type { Trouble } from '../../../../../server/src/core/browse-view'
import { text } from '../../../text'
import { SearchIcon } from '../../parts'
import { destination } from './address'
import { hostOf } from './shown-url'

const t = text.browser

export function NewTab({ onGo, children }: { onGo: (url: string) => void; children?: ReactNode }) {
  const [words, setWords] = useState('')
  return (
    <div className="browser-new">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (words.trim()) onGo(destination(words))
        }}
      >
        <SearchIcon size={18} />
        <input
          type="text"
          inputMode="url"
          enterKeyHint="go"
          autoCapitalize="off"
          {...noAutofill}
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
      {children}
    </div>
  )
}

export function ErrorPage({ trouble, onRetry }: { trouble: Trouble; onRetry: (() => void) | null }) {
  const { title, body } = t.trouble[trouble.kind]
  const host = hostOf(trouble.url)
  return (
    <div className="browser-trouble" role="status">
      <AinaIcon name={trouble.kind === 'certificate' ? 'danger-triangle' : 'danger-circle'} width={32} height={32} />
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
