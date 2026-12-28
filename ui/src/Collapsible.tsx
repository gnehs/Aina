import './base.css'
import './Collapsible.css'
import { useState } from 'react'
import { ArrowRight } from './glyphs'
import type { CollapsibleProps } from './types'

export function Collapsible({ title, defaultOpen, children }: CollapsibleProps) {
  // Only how it starts: a default that changes later must not close what someone opened.
  const [open] = useState(defaultOpen)
  return (
    <details
      className="aina-collapsible aina-block"
      open={open}
      // A required field in a closed one: open it, or sending does nothing that can be seen.
      onInvalidCapture={(e) => {
        e.currentTarget.open = true
      }}
    >
      <summary>
        <ArrowRight />
        <span>{title}</span>
      </summary>
      <div>{children}</div>
    </details>
  )
}
