/** Which projects have an agent in the browser, and which agents wait for the person, who is told. */
import { createElement } from 'react'
import { api } from '../api/client'
import type { Output } from '../api/contract'
import type { NodeId } from '../domain'
import { text } from '../text'
import { AgentAvatar } from '../ui/parts'
import { createActivity } from './activity'
import { notify, takeBack } from './feedback'
import { offer } from './offered'
import { getRoute, navigate } from './router'

export type BrowserActivity = Output<'browser.overview'>['projects'][number]

/** Notices given and not taken back: each waiting thing is told once. */
const told = new Set<string>()

const noticeOf = (id: string) => `browser:${id}`

function tellNeeds(projects: readonly BrowserActivity[]) {
  const waiting = new Set<string>()
  for (const p of projects) {
    for (const n of p.needs) {
      waiting.add(n.id)
      const route = getRoute()
      const watching = route.name === 'node' && route.projectId === p.projectId && route.nodeId === p.nodeId
      if (told.has(n.id)) {
        if (watching) takeBack(noticeOf(n.id))
        continue
      }
      told.add(n.id)
      if (watching) continue
      const { nodeId } = p
      notify(text.browser.needs[n.kind](n.agent.name), {
        id: noticeOf(n.id),
        type: 'warning',
        data: createElement(AgentAvatar, { agent: n.agent, beside: true }),
        description: text.browser.needsBody(p.projectName, n.message),
        duration: Number.POSITIVE_INFINITY,
        ...(nodeId
          ? {
              action: {
                label: text.browser.goSee,
                onAction: () => navigate({ name: 'node', projectId: p.projectId, nodeId: nodeId as NodeId }),
              },
            }
          : {}),
      })
    }
  }
  for (const id of [...told]) {
    if (waiting.has(id)) continue
    told.delete(id)
    takeBack(noticeOf(id))
  }
}

const activity = createActivity(async () => {
  const answer = await api.call('browser.overview', {})
  offer('browser', answer.offered)
  return answer
}, tellNeeds)
export const watchBrowsers = activity.watch
export const refreshBrowsers = activity.refresh
export const useBrowserActivity = activity.use
