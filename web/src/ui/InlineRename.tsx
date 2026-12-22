import { isComposing } from '@ui-sdk/core'
import { useEffect, useRef, useState } from 'react'
import { text as t } from '../text'

/**
 * A name field that commits on Enter or blur and cancels on Escape. While an
 * input method is composing, Enter and Escape belong to it: they confirm or
 * drop the candidate and must not commit or cancel the rename.
 */
export function InlineRename({
  initial,
  onCommit,
  onCancel,
  className,
  keepExtension = false,
}: {
  initial: string
  onCommit: (name: string) => void
  onCancel: () => void
  className?: string
  /** Selects a file's name up to its extension, so typing keeps what kind of file it is. */
  keepExtension?: boolean
}) {
  const [value, setValue] = useState(initial)
  const composing = useRef(false)
  const settled = useRef(false)
  const ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus({ preventScroll: true })
    const dot = keepExtension ? el.value.lastIndexOf('.') : -1
    if (dot > 0) el.setSelectionRange(0, dot)
    else el.select()
  }, [keepExtension])

  const finish = (commit: boolean) => {
    if (settled.current) return
    settled.current = true
    if (commit && value.trim() && value.trim() !== initial) onCommit(value)
    else onCancel()
  }

  return (
    <input
      ref={ref}
      className={className}
      value={value}
      aria-label={t.rename.label}
      data-no-drag=""
      data-no-press=""
      enterKeyHint="done"
      spellCheck={false}
      onChange={(e) => setValue(e.target.value)}
      onCompositionStart={() => {
        composing.current = true
      }}
      onCompositionEnd={() => {
        composing.current = false
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (composing.current || isComposing(e)) return
        if (e.key === 'Enter') {
          e.preventDefault()
          finish(true)
        } else if (e.key === 'Escape') {
          e.preventDefault()
          finish(false)
        }
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onBlur={() => finish(true)}
    />
  )
}
