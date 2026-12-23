import './parts.css'
import type { ReactNode } from 'react'

/**
 * Who changed what is beside it, why, and when. The thing it is about carries `data-vein`, a leaf-green line
 * at its left edge (parts.css): `data-vein="new"` draws it once, for a change that happens while one looks.
 */
export function Note({
  avatar,
  who,
  when,
  children,
  actions,
}: {
  avatar: ReactNode
  who: ReactNode
  when: ReactNode
  /** The reason they gave. */
  children?: ReactNode
  /** Small ghost buttons: 撤銷, 看修改. */
  actions?: ReactNode
}) {
  return (
    <aside className="note">
      {avatar}
      <div>
        <div className="note-who">
          <strong>{who}</strong> <span>{when}</span>
        </div>
        {children ? <div className="note-why">{children}</div> : null}
        {actions ? <div className="note-actions">{actions}</div> : null}
      </div>
    </aside>
  )
}
