/** How an editor of one cell opens and ends, whatever is in it. */
import { type RefObject, useEffect, useRef, useState } from 'react'
import type { CellValue, Column } from '../../../../../server/src/kinds/database/model'
import { text } from '../../../text'

const t = text.database.edit

/** Where the editor was left: which way to go next. */
export type Leave = 'stay' | 'next' | 'previous'
export type Commit = (value: CellValue | null, leave: Leave) => void

/** An editor as whatever makes it go away sees it. All of these do nothing once it is done. */
export type OpenEditor = {
  /** Keeps what was entered so far, before the page may close. False when it cannot be kept; then it stays open and says why. */
  save(): boolean
  /** Goes away with what was entered, or says out loud that it was not kept. */
  close(): void
  /** Never mind what was entered. */
  drop(): void
}

export type EditorProps = {
  readonly column: Column
  readonly value: CellValue | null
  /** Where the editor makes itself known while it is open. */
  readonly open: RefObject<OpenEditor | null>
  readonly onCommit: Commit
  readonly onCancel: () => void
  /** Closed with something the column cannot hold: said out loud, since it was not kept. */
  readonly onRefused: (typed: string, why: string) => void
}

type Entered = { readonly value: CellValue | null } | { readonly unreadable: string }

/** How every editor ends: once, and never with something entered that is neither kept nor spoken of. */
export function useEditing(
  { column, open, onCommit, onCancel, onRefused }: EditorProps,
  { touched, entered }: { touched: () => boolean; entered: () => Entered },
) {
  const [wrong, setWrong] = useState(false)
  const ended = useRef<null | 'kept' | 'dropped'>(null)
  const commit = (value: CellValue | null, leave: Leave = 'stay') => {
    if (ended.current) return
    ended.current = 'kept'
    onCommit(value, leave)
  }
  const cancel = () => {
    ended.current = 'dropped'
    onCancel()
  }
  /** On `closing` there is no staying open to put right what cannot be read. */
  const finish = (leave: Leave, closing: boolean) => {
    if (ended.current) return
    const now = entered()
    if ('value' in now) return commit(now.value, leave)
    if (!closing) return setWrong(true)
    onRefused(now.unreadable, t.bad[column.type])
    cancel()
  }
  useEffect(() => {
    open.current = {
      save() {
        if (touched()) finish('stay', false)
        return ended.current !== null || !touched()
      },
      close: () => finish('stay', true),
      drop() {
        ended.current = 'dropped'
      },
    }
  })
  // The page can go away under the editor, when its row or its project does.
  const gone = useRef(() => {})
  useEffect(() => {
    gone.current = () => (touched() ? finish('stay', true) : undefined)
  })
  useEffect(
    () => () => {
      gone.current()
      open.current = null
    },
    [open],
  )
  return { wrong, setWrong, ended, commit, cancel, finish }
}
