import type { Frame, Page } from 'playwright'

/** What a judge writes to use an app: the same steps, first on a phone and then on a desktop. */
export type Steps = (at: {
  app: Frame
  page: Page
  phone: boolean
  /** A picture, and the layout checked as it stands. */
  shot: (name: string) => Promise<void>
}) => Promise<void>
