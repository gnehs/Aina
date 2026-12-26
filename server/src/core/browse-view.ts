/** What a tab tells the frame around its page, and what the person asks of the page through that frame. */

/** Longer is cut before it leaves the browser program: a page may make any of these as long as it likes. */
export const longest = { title: 300, url: 4000, link: 2000, find: 200, code: 60 } as const

export const troubleKinds = [
  'refused_address',
  'closed_address',
  'stand_in_address',
  'no_name',
  'no_answer',
  'timeout',
  'certificate',
  'secure',
  'crashed',
  'other',
] as const
export type TroubleKind = (typeof troubleKinds)[number]
/** Why the page in a tab did not open. `code` is Chromium's own name for it, for whoever looks it up. */
export type Trouble = { readonly kind: TroubleKind; readonly url: string; readonly code: string }

/** The shapes a pointer may take over the picture. A page's own drawing becomes the plain arrow. */
export const cursors = [
  ...(['default', 'pointer', 'text', 'vertical-text', 'wait', 'progress', 'help', 'crosshair', 'cell'] as const),
  ...(['move', 'grab', 'grabbing', 'not-allowed', 'no-drop', 'copy', 'alias', 'zoom-in', 'zoom-out'] as const),
  ...(['col-resize', 'row-resize', 'ew-resize', 'ns-resize', 'nesw-resize', 'nwse-resize', 'none'] as const),
] as const
export type Cursor = (typeof cursors)[number]
export type Under = { readonly cursor: Cursor; readonly link: string | null }

export const findSteps = ['first', 'next', 'previous', 'stop'] as const
export type FindStep = (typeof findSteps)[number]
/** `at` counts from 1; 0 when nothing matches. */
export type Found = { readonly at: number; readonly count: number }
/** Counting stops here. */
export const mostFound = 1000

/** The steps of every Chrome. 1 is the page's own size. */
export const zoomSteps = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5] as const

/** What a person does with a site on a new tab. */
export const siteChanges = ['pin', 'unpin', 'remove'] as const
export type SiteChange = (typeof siteChanges)[number]
