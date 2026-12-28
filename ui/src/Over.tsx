import { createContext, type ReactNode, useContext } from 'react'
import { createPortal } from 'react-dom'
import { pageLook } from './look'

const Inside = createContext(false)

/** What is in something open belongs to it: pressed in there, it must not count as pressed beside it. */
export const Opened = ({ children }: { children: ReactNode }) => <Inside value={true}>{children}</Inside>

/**
 * A dialog stands in the document where it was written. With a look that place may be the coloured sheet of a
 * poster or a cell of a grid, whose styles are not the dialog's and which may lie under what comes after it. So
 * with one it goes to the end of the page, all but a dialog that is opened from another or from a menu.
 */
export function Over({ children }: { children: ReactNode }) {
  const inside = useContext(Inside)
  return pageLook() && !inside ? createPortal(children, document.body) : children
}
