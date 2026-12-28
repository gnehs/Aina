import './base.css'
import './Overlay.css'
import { Popover as Base, PopoverContent, PopoverTitle, PopoverTrigger } from '@ui-sdk/react/popover'
import { Opened, Over } from './Over'
import type { PopoverProps } from './types'

export function Popover({ trigger, open, onOpenChange, title, children }: PopoverProps) {
  return (
    <Base open={open} onOpenChange={(o) => onOpenChange?.(o)}>
      {trigger ? <PopoverTrigger render={trigger} /> : null}
      <Over>
        <PopoverContent className="aina-popover" align="start">
          {title ? <PopoverTitle className="aina-popover-title">{title}</PopoverTitle> : null}
          <Opened>{children}</Opened>
        </PopoverContent>
      </Over>
    </Base>
  )
}
