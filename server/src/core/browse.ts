/** Who works an agent's browser tabs in one project. No value at all: the agent may not use the browser. */
export const browserStates = ['on', 'paused', 'human'] as const
export type BrowserState = (typeof browserStates)[number]

/** One line of the browser record. The web words them; `label` and `host` are names from the page. */
export const browserLogKinds = [
  'open',
  'read',
  'click',
  'type',
  'select',
  'scroll',
  'press',
  'back',
  'reload',
  'upload',
  'screenshot',
  'held',
  'help',
  'asked',
  'approved',
  'rejected',
  'paused',
  'resumed',
  'taken',
  'returned',
  'download',
  'download_failed',
  'refused_address',
  'captcha',
  'crashed',
  'memory',
  'allowed',
  'disallowed',
  'wiped',
] as const
export type BrowserLogKind = (typeof browserLogKinds)[number]
export type BrowserLogEntry = {
  readonly kind: BrowserLogKind
  readonly label: string | null
  readonly host: string | null
  /** Why, in the agent's words. */
  readonly reason: string | null
}
