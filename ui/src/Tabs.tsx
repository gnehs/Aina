import './base.css'
import './Data.css'
import { Tabs as Base, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs'
import type { TabsProps } from './types'

export function Tabs<Value extends string>({ label, items, value, defaultValue, onChange }: TabsProps<Value>) {
  return (
    <Base
      value={value}
      defaultValue={value === undefined ? (defaultValue ?? items[0]?.value) : undefined}
      onValueChange={(next) => {
        const picked = items.find((i) => i.value === next)
        if (picked) onChange?.(picked.value)
      }}
    >
      <TabsList className="aina-tabs" aria-label={label}>
        {items.map((i) => (
          <TabsTab key={i.value} value={i.value} className="aina-tab">
            {i.label}
          </TabsTab>
        ))}
      </TabsList>
      {items.map((i) => (
        <TabsPanel key={i.value} value={i.value}>
          {i.content}
        </TabsPanel>
      ))}
    </Base>
  )
}
