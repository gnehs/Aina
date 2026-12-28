import './base.css'
import './Overlay.css'
import {
  Menu as Base,
  MenuItem as BaseItem,
  MenuSeparator as BaseSeparator,
  MenuContent,
  MenuTrigger,
} from '@ui-sdk/react/menu'
import type { ReactNode } from 'react'
import { Opened } from './Over'
import type { MenuItemProps, MenuProps } from './types'

export function Menu({ trigger, children }: MenuProps) {
  return (
    <Base>
      <MenuTrigger render={trigger} />
      <MenuContent className="aina-menu" align="end">
        <Opened>{children}</Opened>
      </MenuContent>
    </Base>
  )
}

export function MenuItem({ onSelect, danger, disabled, children }: MenuItemProps) {
  return (
    <BaseItem className="aina-menu-item" onSelect={() => onSelect()} destructive={danger} disabled={disabled}>
      {children}
    </BaseItem>
  )
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="aina-menu-label">{children}</div>
}

export function MenuSeparator() {
  return <BaseSeparator className="aina-menu-separator" />
}
