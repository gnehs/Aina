/** A project's automations as the screens that show them read and change them. */
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import type { NodeId, ProjectId } from '../../domain'
import { notify, reportFailure } from '../../state/feedback'

export type Listing = Output<'automation.list'>
export type Trigger = Listing['triggers'][number]
/** Runs one change, says what came of it and shows the list as it is afterwards. Whether it worked. */
export type Act = (work: () => Promise<unknown>, done?: string) => Promise<boolean>

/** How often what ran by itself shows up. */
const againMs = 5_000

/** null until it is read. `on`: whether the person may see them at all. */
export function useListing(projectId: ProjectId, on = true) {
  const [listing, setListing] = useState<Listing | 'failed' | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setListing(await api.call('automation.list', { projectId }))
  }, [projectId])
  const start = useCallback(() => {
    load().catch((error) => {
      setListing((was) => was ?? 'failed')
      reportFailure(error)
    })
  }, [load])
  useEffect(() => {
    if (!on) return
    start()
    const timer = setInterval(() => {
      // The next round asks again; one that failed is no news.
      if (!document.hidden) load().catch(() => {})
    }, againMs)
    return () => clearInterval(timer)
  }, [on, load, start])

  const act: Act = async (work, done) => {
    setBusy(true)
    try {
      await work()
      if (done) notify(done, { type: 'success' })
      await load()
      return true
    } catch (error) {
      reportFailure(error)
      return false
    } finally {
      setBusy(false)
    }
  }
  return { listing, load, start, act, busy }
}
export type Automations = ReturnType<typeof useListing>

/** The app whose details have it. null: it runs none, or one that was deleted, and only the project's page has it. */
export const appOf = ({ action }: Trigger): NodeId | null =>
  action.kind === 'app' && action.title !== null ? action.nodeId : null

/** How many wait for somebody. One that someone switched off is as they want it. */
export const stuckIn = (triggers: readonly Trigger[]): number =>
  triggers.filter(
    (t) =>
      t.paused !== 'person' &&
      t.paused !== 'agent' &&
      t.standing?.code !== 'project_paused' &&
      (t.standing || t.lastRun?.state === 'failed'),
  ).length
