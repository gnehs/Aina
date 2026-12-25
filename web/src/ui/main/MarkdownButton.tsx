import { AinaIcon } from '@aina/ui'
import { createPortal } from 'react-dom'
import { text } from '../../text'
import { slot } from './slot'

const place = slot()

/** Its place in the title bar, just before the details button. It takes no room while it is empty. */
export function MarkdownSlot() {
  return <span className="titlebar-slot" ref={place.ref} />
}

/** Switches a doc between its two editors. */
export function MarkdownButton({ pressed, onClick }: { pressed: boolean; onClick: () => void }) {
  const at = place.useAt()
  const label = text.doc.markdown.toggle
  return at
    ? createPortal(
        <button
          type="button"
          className="aina-button titlebar-action doc-markdown-toggle"
          data-variant="ghost"
          aria-label={label}
          aria-pressed={pressed}
          onClick={onClick}
        >
          <AinaIcon name="code" />
          <span className="label-wide">{label}</span>
        </button>,
        at,
      )
    : null
}
