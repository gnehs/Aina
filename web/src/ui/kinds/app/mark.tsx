import './app.css'
import { Globe } from 'lucide-react'
import { text } from '../../../text'
import { useAccess } from './access'
import { type Opened, useOpened } from './store'

/** In the title bar, only while anyone with the link can open the APP: seen without opening the details. */
export default function Mark() {
  const opened = useOpened()
  return opened ? <Public key={opened.store.nodeId} {...opened} /> : null
}

function Public({ store }: Opened) {
  const level = useAccess(store)?.access.level
  if (level !== 'link') return null
  return (
    <span className="app-public">
      <Globe size={14} strokeWidth={1.75} aria-hidden="true" />
      {text.app.access.mark}
    </span>
  )
}
