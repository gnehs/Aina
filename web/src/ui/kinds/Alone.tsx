import './alone.css'
import { Button } from '@aina/ui'
import type { ReactNode } from 'react'
import type { Tool } from '../../domain'
import { openSettings } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'

/** What stands in the middle of the paper where an app, the browser or the terminal has nothing to show. */
export function Alone({
  mark,
  title,
  body,
  late,
  news,
  children,
}: {
  mark?: ReactNode
  title: string
  body?: string | null | undefined
  /** Only after a moment: for a wait that is mostly over before anyone reads of it. */
  late?: boolean
  /** Read out when it comes. Not for a mere wait, which only makes noise. */
  news?: boolean
  /** Buttons, one of them primary at most. */
  children?: ReactNode
}) {
  return (
    <div className={late ? 'alone late' : 'alone'} role={news ? 'status' : undefined}>
      <div>
        {mark}
        <h2>{title}</h2>
        {body ? <p>{body}</p> : null}
        {children ? <div className="alone-actions">{children}</div> : null}
      </div>
    </div>
  )
}

/** Only an admin can do something about it, so only they get the reason and the way there. */
export function NotReady({
  of,
  why,
  problem,
}: {
  of: Tool
  /** The server's name for what is wrong, and its words for it. */
  why: string | null
  problem: string | null
}) {
  const isAdmin = useWorkspace((s) => s.me?.isAdmin ?? false)
  const t = text.notReady
  const state = why === 'off' || why === 'absent' ? 'off' : 'broken'
  if (!isAdmin) return <Alone title={t[state][of]} body={t.askAdmin[state]} />
  return (
    <Alone title={t[state][of]} body={why === 'off' ? text[of].admin.lead : problem}>
      <Button variant="primary" onClick={() => openSettings(of)}>
        {why === 'off' ? t.settings.off : t.settings.broken}
      </Button>
    </Alone>
  )
}
