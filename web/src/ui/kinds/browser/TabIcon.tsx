import { AinaIcon } from '@aina/ui'
import { useState } from 'react'
import type { DeskState } from '../../../../../server/src/actions/browser'
import type { ProjectId } from '../../../domain'
import { AgentAvatar, agentFaceOf } from '../../parts'
import { Spin } from '../Spin'
import type { DeskAgent } from './Cards'

export type Tab = DeskState['tabs'][number]

/** What the tab shows, and over its corner the agent whose tab it is. */
export function TabIcon({ agent, ...shown }: { tab: Tab; projectId: ProjectId; agent: DeskAgent | null }) {
  if (!agent) return <PageIcon {...shown} />
  return (
    <span className="browser-tab-icon">
      <PageIcon {...shown} />
      <AgentAvatar agent={agentFaceOf(agent)} size={16} beside />
    </span>
  )
}

/** The site's own icon, drawn anew and kept by Aina: nothing here is asked of the site. */
function PageIcon({ tab, projectId }: { tab: Tab; projectId: ProjectId }) {
  if (tab.loading) return <Spin className="browser-spin" />
  if (tab.app) return <AinaIcon name="window-frame" width={16} height={16} />
  if (tab.icon && !tab.trouble) return <SiteIcon key={tab.icon} src={`/api/browser/icon/${projectId}/${tab.icon}`} />
  return <AinaIcon name="global" width={16} height={16} />
}

function SiteIcon({ src }: { src: string }) {
  const [broken, setBroken] = useState(false)
  if (broken) return <AinaIcon name="global" width={16} height={16} />
  return (
    <img
      className="browser-icon"
      src={src}
      alt=""
      width={16}
      height={16}
      draggable={false}
      onError={() => setBroken(true)}
    />
  )
}
