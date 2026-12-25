import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@ui-sdk/react/popover'
import type { ReactNode, RefObject } from 'react'

export type PopoverController = NonNullable<Parameters<typeof Popover>[0]['controller']>

/** A button with a number on it while it is in use, and what it opens beside it, or from the bottom of a phone. */
export function ToolPopover({
  icon,
  label,
  count,
  badge,
  controller,
  trigger,
  onOpen,
  onOpenChange,
  children,
}: {
  icon: ReactNode
  label: string
  count: number
  /** What the number says, when it is not simply how many. */
  badge?: string
  controller?: PopoverController
  trigger?: RefObject<HTMLButtonElement | null>
  onOpen?: () => void
  onOpenChange?: (open: boolean) => void
  children: ReactNode
}) {
  return (
    <Popover
      controller={controller}
      presentation="auto"
      onOpenChange={(open, details) => {
        if (open && details.reason !== 'imperative') onOpen?.()
        onOpenChange?.(open)
      }}
    >
      <PopoverTrigger
        ref={trigger}
        className="aina-button db-tool"
        data-small=""
        data-variant="ghost"
        {...(count ? { 'data-on': '' } : {})}
      >
        {icon}
        <span className="db-tool-label">{label}</span>
        {count ? (
          <span className="db-tool-count">
            <span aria-hidden="true">{count}</span>
            {badge ? <span className="visually-hidden">{badge}</span> : null}
          </span>
        ) : null}
      </PopoverTrigger>
      <PopoverContent className="aina-popover db-popover" align="start" sideOffset={6}>
        <PopoverTitle className="aina-popover-title">{label}</PopoverTitle>
        {children}
      </PopoverContent>
    </Popover>
  )
}
