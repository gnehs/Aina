/** Which projects have an agent in the browser, and which agents wait for the person, who is told. */
import { createElement } from 'react'
import { api } from '../api/client'
import type { Output } from '../api/contract'
import { text } from '../text'
import { AgentAvatar } from '../ui/parts'
import { createActivity } from './activity'
import { notify, takeBack } from './feedback'
import { offer } from './offered'
import { getRoute, navigate, toolRoute } from './router'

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
      const watching = route.name === 'tool' && route.tool === 'browser' && route.projectId === p.projectId
      if (told.has(n.id)) {
        if (watching) takeBack(noticeOf(n.id))
        continue
      }
      told.add(n.id)
      if (watching) continue
      notify(text.browser.needs[n.kind](n.agent.name), {
        id: noticeOf(n.id),
        type: 'warning',
        data: createElement(AgentAvatar, { agent: n.agent, beside: true }),
        description: text.browser.needsBody(p.projectName, n.message),
        duration: Number.POSITIVE_INFINITY,
        action: {
          label: text.browser.goSee,
          onAction: () => navigate(toolRoute(p.projectId, 'browser')),
        },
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
