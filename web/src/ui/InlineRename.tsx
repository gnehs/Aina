import { noAutofill } from '@aina/ui/no-autofill'
import { isComposing } from '@ui-sdk/core'
import { useEffect, useRef, useState } from 'react'
import { workspace } from '../state/workspace'
import { text as t } from '../text'

/**
 * A name field that commits on Enter or blur and cancels on Escape. While an
 * input method is composing, Enter and Escape belong to it: they confirm or
 * drop the candidate and must not commit or cancel the rename.
 *
 * The field itself holds what is typed: given a `value`, React would write it back over a character it has not
 * heard of yet when something else is drawn at that moment.
 */
export function InlineRename({
  initial,
  draft,
  onCommit,
  onCancel,
  onEnter,
  refuse,
  className,
  keepExtension = false,
}: {
  /** The name when the box opens. It may get another one behind the box, which is not something typed here. */
  initial: string
  /** What was typed before, for another try. */
  draft?: string
  onCommit: (name: string) => void
  onCancel: () => void
  /** After either of them, when it was Enter: the person goes on typing. */
  onEnter?: () => void
  /** Turns a name down after saying why. Enter then leaves the box open; `leaving` is a press elsewhere. */
  refuse?: (name: string, leaving: boolean) => boolean
  className?: string
  /** Selects a file's name up to its extension, so typing keeps what kind of file it is. */
  keepExtension?: boolean
}) {
  const [from] = useState(initial)
  const [opened] = useState(draft ?? initial)
  const typed = useRef(opened)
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

  useEffect(workspace.holdTrees, [])

  const finish = (commit: boolean, leaving = false) => {
    if (settled.current) return
    const value = typed.current
    const renamed = commit && value.trim() !== '' && value.trim() !== from
    const refused = renamed && refuse?.(value, leaving)
    if (refused && !leaving) return
    settled.current = true
    if (renamed && !refused) onCommit(value)
    else onCancel()
  }

  return (
    <input
      ref={ref}
      className={className}
      {...noAutofill}
      defaultValue={opened}
      aria-label={t.rename.label}
      data-no-drag=""
      data-no-press=""
      enterKeyHint="done"
      spellCheck={false}
      onChange={(e) => {
        typed.current = e.target.value
      }}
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
          if (settled.current) onEnter?.()
        } else if (e.key === 'Escape') {
          e.preventDefault()
          finish(false)
        }
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onBlur={() => finish(true, true)}
    />
  )
}
