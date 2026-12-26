import { AinaIcon, Button } from '@aina/ui'
/** What stands where a page would: a new tab, and a page that did not open. */
import { type ReactNode, useState } from 'react'
import type { Trouble } from '../../../../../server/src/core/browse-view'
import type { ProjectId } from '../../../domain'
import { text } from '../../../text'
import { SearchIcon } from '../../parts'
import { AddressField } from './AddressField'
import { destination } from './address'
import type { Open } from './History'
import { hostOf } from './shown-url'

const t = text.browser

type NewTabProps = {
  projectId: ProjectId
  /** The tab is the person's to work: only then are pages offered. */
  suggests: boolean
  onGo: (url: string) => void
  onOpen: Open
  children?: ReactNode
}

export function NewTab({ projectId, suggests, onGo, onOpen, children }: NewTabProps) {
  const [words, setWords] = useState('')
  const [box, setBox] = useState<HTMLFormElement | null>(null)
  return (
    <div className="browser-new">
      <form
        ref={setBox}
        onSubmit={(e) => {
          e.preventDefault()
          if (words.trim()) onGo(destination(words))
        }}
      >
        <SearchIcon size={18} />
        <AddressField
          projectId={projectId}
          box={box}
          value={words}
          quiet={!suggests}
          onType={setWords}
          onOpen={onOpen}
          aria-label={t.addressHint}
          placeholder={t.addressHint}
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
