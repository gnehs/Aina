import { createContext, type ReactNode, useContext } from 'react'
import { createPortal } from 'react-dom'

const Inside = createContext(false)

/** What is in something open belongs to it: pressed in there, it must not count as pressed beside it. */
export const Opened = ({ children }: { children: ReactNode }) => <Inside value={true}>{children}</Inside>

/**
 * Where a dialog or a popover is written may be the coloured sheet of a poster or a cell of a grid, whose styles are not the
 * dialog's and which may lie under what comes after it. So it goes to the end of the page, all but one that
 * is opened from another or from a menu.
 */
export function Over({ children }: { children: ReactNode }) {
  const inside = useContext(Inside)
  return inside ? children : createPortal(children, document.body)
}
