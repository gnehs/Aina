import { AinaIcon, IconButton } from '@aina/ui'
import { Drawer, DrawerBackdrop, DrawerContent, DrawerTitle } from '@ui-sdk/react/drawer'
import type { ReactNode } from 'react'
import { text } from '../../text'
import { useIsWide, useMediaQuery } from '../hooks'

/**
 * One thing of a list, beside the list where there is room and over it where there is not. Unlike the
 * details of a page (main/Details.tsx) it is there because something is chosen, so it is not remembered.
 */
export function SidePanel({
  id,
  open,
  title,
  onClose,
  children,
}: {
  id: string
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const beside = useMediaQuery('(min-width: 1100px)')
  const side = useIsWide() ? 'right' : 'bottom'
  const close = (
    <IconButton label={text.details.close} onClick={onClose}>
      <AinaIcon name="close" />
    </IconButton>
  )
  if (beside) {
    return open ? (
      <aside
        id={id}
        className="details"
        aria-labelledby={`${id}-title`}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !e.defaultPrevented) onClose()
        }}
      >
        <div className="panel-head">
          <h2 id={`${id}-title`} className="panel-title">
            {title}
          </h2>
          {close}
        </div>
        <div className="panel-body">{children}</div>
      </aside>
    ) : null
  }
  return (
    <Drawer open={open} onOpenChange={(o) => !o && onClose()} side={side}>
      <DrawerBackdrop className="drawer-backdrop" />
      <DrawerContent id={id} className="panel" data-side={side}>
        <div className="panel-head">
          <DrawerTitle className="panel-title">{title}</DrawerTitle>
          {close}
        </div>
        <div className="panel-body">{children}</div>
      </DrawerContent>
    </Drawer>
  )
}
