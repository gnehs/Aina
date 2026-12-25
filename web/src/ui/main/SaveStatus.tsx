import { createPortal } from 'react-dom'
import { text } from '../../text'
import { slot } from './slot'

export type Save = 'idle' | 'editing' | 'saving' | 'saved' | 'offline' | 'failed' | 'conflict'

const place = slot()

/** Its place in the title bar, the same for whatever is open. It stands there empty, so that what comes in is read out. */
export function SaveSlot() {
  return <p className="save-status" role="status" ref={place.ref} />
}

/** One word on whether what was just done here is on the server. Why it is not, and what to do, is said by the page. */
export function SaveStatus({ is }: { is: Save }) {
  const at = place.useAt()
  const word = text.main.save[is]
  return at && word ? createPortal(<span data-state={is}>{word}</span>, at) : null
}
