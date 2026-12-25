import { AinaIcon } from '@aina/ui'
import { createPortal } from 'react-dom'
import { text } from '../../text'
import { slot } from '../main/slot'

const place = slot()

/** Its place in the title bar of a project's password manager. It takes no room while it is empty. */
export function AddSlot() {
  return <span className="titlebar-slot" ref={place.ref} />
}

export function TitlebarAdd({ onClick }: { onClick: () => void }) {
  const at = place.useAt()
  const label = text.secrets.add
  return at
    ? createPortal(
        <button
          type="button"
          className="aina-button titlebar-action"
          data-variant="ghost"
          aria-label={label}
          onClick={onClick}
        >
          <AinaIcon name="add" />
          <span className="label-wide">{label}</span>
        </button>,
        at,
      )
    : null
}
