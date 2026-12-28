import { AinaIcon } from '@aina/ui'
import type { DeskState } from '../../../../../server/src/actions/browser'
import type { ProjectId } from '../../../domain'
import { Spin } from '../Spin'
import { SiteIcon } from './SiteIcon'

export type Tab = DeskState['tabs'][number]

/** The site's own icon, drawn anew and kept by Aina: nothing here is asked of the site. */
export function TabIcon({ tab, projectId }: { tab: Tab; projectId: ProjectId }) {
  if (tab.loading) return <Spin className="browser-spin" />
  if (tab.app) return <AinaIcon name="window-frame" width={16} height={16} />
  if (tab.icon && !tab.trouble) return <SiteIcon key={tab.icon} src={`/api/browser/icon/${projectId}/${tab.icon}`} />
  return <AinaIcon name="global" width={16} height={16} />
}
