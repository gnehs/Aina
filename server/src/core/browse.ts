/** Who works an agent's browser tabs in one project. No value at all: the agent may not use the browser. */
export const browserStates = ['on', 'paused', 'human'] as const
export type BrowserState = (typeof browserStates)[number]

/** How an agent has a tab's pages laid out. Two, and no widths of its own: few to choose from, and nothing odd to a site. */
export const tabSizes = ['desktop', 'phone'] as const
export type TabSize = (typeof tabSizes)[number]

/** How bad a line of a page's console is, mildest first. */
export const consoleLevels = ['debug', 'info', 'warning', 'error'] as const
export type ConsoleLevel = (typeof consoleLevels)[number]

/** One line of the browser record. The web words them; `label` and `host` are names from the page. */
export const browserLogKinds = [
  'open',
  'read',
  'click',
  'type',
  'fill',
  'select',
  'scroll',
  'press',
  'back',
  'reload',
  'resize',
  'upload',
  'screenshot',
  'devtools',
  'held',
  'help',
  'asked',
  'approved',
  /** To fill in what an item of the password manager hides, on this site from now on. */
  'site_agreed',
  'rejected',
  /** To read what a website answers in one tab, asked of the person and what they said. */
  'contents_asked',
  'contents_agreed',
  'contents_rejected',
  'paused',
  'resumed',
  'taken',
  'returned',
  'download',
  'download_failed',
  'refused_address',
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

/** Characters an agent may type by keys in one action: each is looked at before it is sent. */
export const longestTypedByKeys = 1000
