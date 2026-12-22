import { AppWindow, Globe, LoaderCircle } from 'lucide-react'
import { useState } from 'react'
import type { DeskState } from '../../../../../server/src/actions/browser'
import type { ProjectId } from '../../../domain'

export type Tab = DeskState['tabs'][number]

/** The site's own icon, drawn anew and kept by Aina: nothing here is asked of the site. */
export function TabIcon({ tab, projectId }: { tab: Tab; projectId: ProjectId }) {
  const look = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const
  if (tab.loading) return <LoaderCircle {...look} className="spin browser-spin" />
  if (tab.app) return <AppWindow {...look} />
  if (tab.icon && !tab.trouble) return <SiteIcon key={tab.icon} src={`/api/browser/icon/${projectId}/${tab.icon}`} />
  return <Globe {...look} />
}

function SiteIcon({ src }: { src: string }) {
  const [broken, setBroken] = useState(false)
  if (broken) return <Globe size={16} strokeWidth={1.75} aria-hidden="true" />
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
