/**
 * What aina and the browser program say to each other over one Unix socket. The browser program knows
 * profiles, lanes and tabs as opaque names; who a lane belongs to, and whether it may act, is settled
 * before a request is sent.
 *
 * A frame on the wire: header length and body length (uint32 each), the header as JSON, then the body
 * as raw bytes (pictures and file contents).
 */

/** `<user id>/<project id>`: one browser, one set of logins, one folder. */
export type ProfileKey = string
/** Whose tabs these are: an agent's id, or `owner` for tabs the person opened themselves. */
export type LaneId = string
export type TabId = string
/** An element as browser_read numbered it, e.g. `e12`. Never reused within a tab. */
export type ElementRef = string

export type TabInfo = {
  readonly id: TabId
  readonly lane: LaneId
  readonly url: string
  readonly title: string
  readonly loading: boolean
  /** The tab a link or a page's own script opened it from, while both are open. */
  readonly opener: TabId | null
}

/** How a page is laid out, in CSS pixels. `touch`: as on a phone. `sharp`: two dots to a pixel. */
export type PageSize = {
  readonly width: number
  readonly height: number
  readonly touch: boolean
  readonly sharp: boolean
}

/** What is under the pointer when a person asks for the menu, and what they had selected. */
export type Spot = {
  readonly link: string | null
  readonly image: string | null
  readonly selection: string
  readonly editable: boolean
  readonly back: boolean
  readonly forward: boolean
}
/** Longer selections are cut here. */
export const longestSelection = 200_000

export const failureCodes = [
  'no_chromium',
  'no_sandbox',
  'busy',
  'crashed',
  'crash_loop',
  'interrupted',
  'timeout',
  'no_tab',
  'too_many_tabs',
  'bad_url',
  'refused_address',
  'stand_in_address',
  'unreachable',
  'stale_ref',
  'not_visible',
  'covered',
  'secret_field',
  'captcha',
  'not_editable',
  'no_option',
  'bad_key',
  'no_chooser',
  'approval_changed',
  'internal',
] as const
export type FailureCode = (typeof failureCodes)[number]

/** `detail` is a name or a list from the page or the program, never a whole sentence. */
export class BrowserFailure extends Error {
  constructor(
    readonly code: FailureCode,
    readonly detail: string = '',
  ) {
    super(detail ? `${code}: ${detail}` : code)
  }
}

/** Kinds of buttons that send something out. The person approves these one press at a time. */
export const guardKinds = ['pay', 'send', 'publish', 'delete', 'agree', 'submit'] as const
export type GuardKind = (typeof guardKinds)[number]

/** One element as the platform sees it, for the approval the person reads and the check at the press. */
export type Inspected = {
  readonly ref: ElementRef
  readonly label: string
  readonly guard: GuardKind | null
  readonly url: string
  /** Changes when the page moves on or anything filled in on it changes. */
  readonly fingerprint: string
}

export type AgentAction =
  | { readonly type: 'click'; readonly ref: ElementRef }
  /** A place on the page instead of an element, for what the reading has no number for. */
  | { readonly type: 'click_at'; readonly x: number; readonly y: number }
  | { readonly type: 'type'; readonly ref: ElementRef; readonly text: string; readonly append: boolean }
  | { readonly type: 'select'; readonly ref: ElementRef; readonly options: readonly string[] }
  | { readonly type: 'scroll'; readonly ref: ElementRef | null; readonly direction: 'up' | 'down' }
  | { readonly type: 'press'; readonly key: string }
  | { readonly type: 'back' }
  | { readonly type: 'reload' }
  | { readonly type: 'upload'; readonly ref: ElementRef; readonly files: readonly string[] }

/** An approved press: it goes through only while the page is as the person saw it. */
export type Pass = { readonly ref: ElementRef; readonly fingerprint: string }

export type ActResult =
  | { readonly blocked: Inspected }
  | {
      readonly blocked: null
      readonly tab: TabInfo
      /** What was acted on, for the record: a role and a name from the page. */
      readonly label: string
      /** Text of a dialog the page opened and what was answered for the agent. */
      readonly dialog: { readonly message: string; readonly accepted: boolean } | null
      readonly newTabs: readonly TabInfo[]
    }

export type Snapshot = {
  readonly tab: TabInfo
  readonly text: string
  /** Where the next part starts, or null at the end. */
  readonly next: number | null
  /** A challenge only a person may answer is on the page. */
  readonly captcha: boolean
}

export type Pointer = {
  readonly kind: 'move' | 'down' | 'up' | 'wheel'
  readonly x: number
  readonly y: number
  readonly button: 'none' | 'left' | 'middle' | 'right'
  readonly buttons: number
  readonly clicks: number
  readonly modifiers: number
  readonly dx: number
  readonly dy: number
}
export type HumanInput =
  | ({ readonly type: 'pointer' } & Pointer)
  | {
      readonly type: 'touch'
      readonly kind: 'start' | 'move' | 'end' | 'cancel'
      readonly points: readonly { readonly x: number; readonly y: number; readonly id: number }[]
    }
  | {
      readonly type: 'key'
      readonly kind: 'down' | 'up'
      readonly key: string
      readonly code: string
      readonly keyCode: number
      readonly text: string
      readonly modifiers: number
    }
  /** Finished text: a paste, or what an input method settled on. */
  | { readonly type: 'text'; readonly text: string }
  /** Text an input method is still composing. */
  | { readonly type: 'compose'; readonly text: string }
  | { readonly type: 'go'; readonly to: 'back' | 'forward' | 'reload' }

/** What draws pages. `asked` is the setting, `using` what a running browser reported. */
export type GraphicsReport = {
  readonly asked: 'off' | 'auto' | 'intel' | 'nvidia'
  readonly using: 'unknown' | 'cpu' | 'gpu'
  /** Chromium's own feature status, as chrome://gpu shows it. */
  readonly features: Readonly<Record<string, string>>
  readonly device: string
  readonly note: 'none' | 'no_device' | 'not_used' | 'not_sandboxed' | 'gpu_crashed'
}

export type Requests = {
  /** Whether a browser can run here, and why not. */
  hello: { in: object; out: { version: string | null; graphics: GraphicsReport } }
  tabs: { in: { profile: ProfileKey }; out: { running: boolean; tabs: readonly TabInfo[] } }
  /** Opens a new tab, or takes an existing one to another address. */
  navigate: {
    /** `person`: asked for by the person, who may do this in a lane they have taken over. */
    in: { profile: ProfileKey; lane: LaneId; tab: TabId | null; url: string; person: boolean }
    out: TabInfo
  }
  read: { in: { profile: ProfileKey; lane: LaneId; tab: TabId; from: number; limit: number }; out: Snapshot }
  act: {
    in: { profile: ProfileKey; lane: LaneId; tab: TabId; action: AgentAction; pass: Pass | null }
    out: ActResult
  }
  inspect: { in: { profile: ProfileKey; lane: LaneId; tab: TabId; ref: ElementRef }; out: Inspected }
  screenshot: { in: { profile: ProfileKey; lane: LaneId; tab: TabId }; out: TabInfo }
  /** `lane` null: whoever's it is. */
  close_tab: { in: { profile: ProfileKey; lane: LaneId | null; tab: TabId }; out: object }
  close_lane: { in: { profile: ProfileKey; lane: LaneId }; out: object }
  /** Stops whatever the lane is in the middle of. `human`: a person takes over, and pages may ask them things. */
  interrupt: { in: { profile: ProfileKey; lane: LaneId; human: boolean }; out: object }
  /** The person gives the lane back: whatever is filled in on its pages is theirs and stays hidden. */
  seal: { in: { profile: ProfileKey; lane: LaneId }; out: object }
  /** Keeps a browser open that nobody is using right now. */
  touch: { in: { profile: ProfileKey }; out: object }
  watch: { in: { profile: ProfileKey; tab: TabId }; out: object }
  unwatch: { in: { profile: ProfileKey; tab: TabId }; out: object }
  input: { in: { profile: ProfileKey; tab: TabId; input: HumanInput }; out: object }
  /**
   * The right button going down, and what a menu for that place offers. null: the page showed a menu of
   * its own. Without a place it is about what has focus. `word` selects the word there if nothing else is.
   */
  menu: {
    in: {
      profile: ProfileKey
      tab: TabId
      at: { x: number; y: number } | null
      modifiers: number
      word: boolean
    }
    out: { spot: Spot | null }
  }
  /** The text the person selected. Never what a password field holds. */
  selection: { in: { profile: ProfileKey; tab: TabId }; out: { text: string } }
  /** null: the usual desktop size. */
  resize: { in: { profile: ProfileKey; tab: TabId; size: PageSize | null }; out: object }
  answer_dialog: { in: { profile: ProfileKey; tab: TabId; accept: boolean; text: string }; out: object }
  answer_chooser: { in: { profile: ProfileKey; tab: TabId; files: readonly string[] }; out: object }
  /** Adds the request's body to a file being handed over. The first piece names it; answers with its id. */
  put_file: { in: { profile: ProfileKey; id: string | null; name: string }; out: { id: string } }
  /** Reads a finished download from `offset`; an empty body is its end. */
  take_file: { in: { profile: ProfileKey; id: string; offset: number }; out: object }
  drop_file: { in: { profile: ProfileKey; id: string }; out: object }
  /** Closes the browser. Its tabs come back when one is used again. */
  sleep: { in: { profile: ProfileKey }; out: object }
  /** Closes the browser and deletes everything it kept: logins, history, tabs. */
  wipe: { in: { profile: ProfileKey }; out: object }
}
export type RequestName = keyof Requests

export type Events = {
  tabs: { profile: ProfileKey; running: boolean; tabs: readonly TabInfo[] }
  frame: { profile: ProfileKey; tab: TabId; width: number; height: number }
  /** Where an agent is about to press, in the page's CSS pixels. */
  point: { profile: ProfileKey; tab: TabId; x: number; y: number }
  /** The page asks the person watching: an alert, a question, or which file. Only while they are in control. */
  dialog: { profile: ProfileKey; tab: TabId; kind: 'alert' | 'confirm' | 'prompt'; message: string; preset: string }
  chooser: { profile: ProfileKey; tab: TabId; multiple: boolean }
  download: {
    profile: ProfileKey
    lane: LaneId
    id: string
    name: string
    size: number
    state: 'started' | 'finished' | 'failed' | 'too_big'
  }
  stopped: { profile: ProfileKey; why: 'crashed' | 'memory' | 'idle' }
}
export type EventName = keyof Events

export type ToBrowser = {
  readonly [N in RequestName]: { readonly id: number; readonly name: N; readonly input: Requests[N]['in'] }
}[RequestName]
export type BrowserEvent = { readonly [N in EventName]: { readonly event: N; readonly value: Events[N] } }[EventName]
export type FromBrowser =
  | { readonly id: number; readonly ok: true; readonly value: unknown }
  | { readonly id: number; readonly ok: false; readonly code: FailureCode; readonly detail: string }
  | BrowserEvent

const noBody = new Uint8Array(0)
const maxFrame = 64 * 1024 * 1024

export function encodeFrame(header: ToBrowser | FromBrowser, body: Uint8Array = noBody): Buffer {
  const head = Buffer.from(JSON.stringify(header))
  const lengths = Buffer.alloc(8)
  lengths.writeUInt32BE(head.length, 0)
  lengths.writeUInt32BE(body.length, 4)
  return Buffer.concat([lengths, head, body])
}

/** Feed it what the socket gives; it calls back once per whole frame. Throws on a frame no side sends. */
export function frameReader<T>(onFrame: (header: T, body: Buffer) => void): (chunk: Uint8Array) => void {
  let held: Buffer[] = []
  let size = 0
  let need = 8
  return (chunk) => {
    held.push(Buffer.from(chunk))
    size += chunk.length
    if (size < need) return
    let all = Buffer.concat(held)
    for (;;) {
      need = 8
      if (all.length < need) break
      const [head, body] = [all.readUInt32BE(0), all.readUInt32BE(4)]
      if (head + body > maxFrame) throw new Error('frame too large')
      need = 8 + head + body
      if (all.length < need) break
      onFrame(JSON.parse(all.toString('utf8', 8, 8 + head)) as T, all.subarray(8 + head, need))
      all = all.subarray(need)
    }
    held = all.length ? [all] : []
    size = all.length
  }
}
