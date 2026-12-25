import { AinaIcon } from '@aina/ui'
import type { ReactNode } from 'react'
import type { ViewType } from '../../../../../server/src/kinds/database/model'

export const viewIcons: Record<ViewType, ReactNode> = {
  table: <AinaIcon name="table-minimalistic" />,
  calendar: <AinaIcon name="calendar" />,
  timeline: <AinaIcon name="chart-gantt" />,
  gallery: <AinaIcon name="gallery" />,
}
