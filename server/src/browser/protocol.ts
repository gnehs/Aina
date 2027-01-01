/**
 * What aina and the browser program say to each other over one Unix socket. The browser program knows
 * profiles, lanes and tabs as opaque names; who a lane belongs to, and whether it may act, is settled
 * before a request is sent.
 *
 * A frame's body (programs/wire.ts) is a picture or the content of a file.
 */

import type { TabSize } from '../core/browse'
import type { FindStep, Found, SiteChange, Trouble, Under } from '../core/browse-view'
import type { OpenedAddress } from '../core/reach'
import type { GivenSettings } from '../core/settings'
import type { Told } from '../programs/config'
import { type Asked, type EventOf, ProgramFailure } from '../programs/wire'
import type { AppAnswer, AppRequest, AppTicket, SiteWish } from './app-requests'
import type { AgentLook, AgentSeen, DevtoolsAnswer, DevtoolsWant } from './devtools-types'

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
  /** Where the tab's icon is kept (icons.ts). */
  readonly icon: string | null
  readonly back: boolean
  readonly forward: boolean
  /** 1 is the page's own size. */
  readonly zoom: number
  /** The page that did not open. null: it did, or is still on its way. */
  readonly trouble: Trouble | null
  /** It shows a page an agent made, by the ticket aina gave for it. Such a tab shows nothing else, ever. */
  readonly app: string | null
  /** How its pages are laid out for the agent. While a person has the tab it is as large as their screen shows it. */
  readonly size: TabSize
}

/** How many dots of a picture there are to a pixel of the page. */
export type Dots = 1 | 2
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
  'no_address',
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
  'closed_address',
  'app_tab',
  'stand_in_address',
  'unreachable',
  'stale_ref',
  'not_visible',
  'covered',
  'secret_field',
  /** Something in it is not the agent's to change a part of. */
  'filled_field',
  /** The field is on another site than the one it was allowed for. */
  'other_site',
  /** The page took the text for something else, as a date field does of what is no date. */
  'not_taken',
  /** Typing by keys came to where it may not go on: a part of the text is typed. */
  'typing_stopped',
  /** A picture would show what was filled in for an agent. */
  'not_hidden',
  'not_editable',
  'no_option',
  'bad_key',
  'no_chooser',
  'no_paste',
  'approval_changed',
  'too_large',
  'internal',
] as const
export type FailureCode = (typeof failureCodes)[number]

export class BrowserFailure extends ProgramFailure<FailureCode> {}

/** Kinds of buttons that send something out. The person approves these one press at a time. */
export const guardKinds = ['pay', 'send', 'publish', 'delete', 'agree', 'submit'] as const
export type GuardKind = (typeof guardKinds)[number]

/** One element as the platform sees it, for the approval the person reads and the check at the press. */
export type Inspected = {
  readonly ref: ElementRef
  readonly label: string
  readonly guard: GuardKind | null
  readonly url: string
  /** Of the frame it is in, as that frame says. null: nobody's, as in a sandbox, or a page an agent made. */
  readonly origin: string | null
  /** Changes when the page moves on or anything filled in on it changes. */
  readonly fingerprint: string
}

export type AgentAction =
  | { readonly type: 'click'; readonly ref: ElementRef }
  /** A place on the page instead of an element, for what the reading has no number for. */
  | { readonly type: 'click_at'; readonly x: number; readonly y: number }
  /** `keys`: a key at a time, for a field that only listens to the keyboard. */
  | {
      readonly type: 'type'
      readonly ref: ElementRef
      readonly text: string
      readonly append: boolean
      readonly keys: boolean
    }
  /**
   * Aina fills in what a person keeps in the password manager: the whole field at once, in the frame it is in, and
   * only while that frame is of `origin`. `hidden`: the agent is never shown the text, wherever a page writes it.
   */
  | {
      readonly type: 'fill'
      readonly ref: ElementRef
      readonly text: string
      readonly hidden: boolean
      readonly origin: string
    }
  | { readonly type: 'select'; readonly ref: ElementRef; readonly options: readonly string[] }
  | { readonly type: 'scroll'; readonly ref: ElementRef | null; readonly direction: 'up' | 'down' }
  | { readonly type: 'press'; readonly key: string }
  | { readonly type: 'back' }
  | { readonly type: 'reload' }
  | { readonly type: 'resize'; readonly size: TabSize }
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
      /** Errors in the console since. null: the developer tools are not open. */
      readonly newErrors: number | null
      /** The field typed in holds something else than what was typed. */
      readonly differs: boolean
    }

export type Snapshot = {
  readonly tab: TabInfo
  readonly text: string
  /** Where the next part starts, or null at the end. */
  readonly next: number | null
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
  /** Of a wheel: a whole notch at once, not one of the many small steps of a pad. */
  readonly notch?: boolean | undefined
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
  | { readonly type: 'go'; readonly to: 'back' | 'forward' | 'reload' | 'reload_fresh' | 'stop' }

/** What draws pages. `asked` is the setting, `using` what a running browser reported. */
export type GraphicsReport = {
  readonly asked: 'off' | 'auto' | 'intel' | 'nvidia'
  readonly using: 'unknown' | 'cpu' | 'gpu'
  /** Chromium's own feature status, as chrome://gpu shows it. */
  readonly features: Readonly<Record<string, string>>
  readonly device: string
  readonly note: 'none' | 'no_device' | 'not_used' | 'not_sandboxed' | 'gpu_crashed'
}

/** A page the person has been to in a tab of their own. */
export type Visit = {
  readonly url: string
  readonly title: string
  /** When, last. */
  readonly at: number
  readonly icon: string | null
}
/** A page offered while an address is typed. */
export type Suggestion = Pick<Visit, 'url' | 'title' | 'icon'>
/** A site on a new tab. `pinned`: the person keeps it there. */
export type Site = {
  readonly url: string
  readonly title: string
  readonly icon: string | null
  readonly pinned: boolean
}
/** `visited`: there is browsing history to look at. */
export type Sites = { readonly sites: readonly Site[]; readonly visited: boolean }

export type Requests = {
  /** Whether a browser can run here, and why not. */
  hello: {
    in: object
    out: {
      readonly version: string | null
      /** It was told no address of Aina's, or one it cannot read, so it could not keep pages away from it. */
      readonly problem: 'no_address' | null
      readonly graphics: GraphicsReport
      /** What the program's own environment says of the settings. */
      readonly given: GivenSettings
    }
  }
  /** The settings as an admin has them now. What runs is not closed for it. */
  configure: { in: Told; out: object }
  /** What an admin opened inside the network, as of now. Connections it no longer covers end. */
  open_addresses: { in: { addresses: readonly OpenedAddress[] }; out: object }
  tabs: { in: { profile: ProfileKey }; out: { running: boolean; tabs: readonly TabInfo[] } }
  /** An agent opens a new tab, or takes one of its own to another address. */
  navigate: {
    /** `app`: the address is a page's an agent made, and aina answers for it. */
    in: {
      profile: ProfileKey
      lane: LaneId
      tab: TabId | null
      url: string
      app?: AppTicket
    }
    out: TabInfo
  }
  /**
   * The person goes somewhere. Answered once the tab is there, not once the page is: how that goes is told
   * by the tab. Without an address: an empty tab, for which nothing is started. A new tab may have been opened
   * from another one of the lane, `beside`, and counts as opened by it.
   */
  visit: {
    in: { profile: ProfileKey; lane: LaneId; tab: TabId | null; url: string | null; beside?: TabId | null }
    out: TabInfo
  }
  read: { in: { profile: ProfileKey; lane: LaneId; tab: TabId; from: number; limit: number }; out: Snapshot }
  act: {
    in: { profile: ProfileKey; lane: LaneId; tab: TabId; action: AgentAction; pass: Pass | null }
    out: ActResult
  }
  inspect: { in: { profile: ProfileKey; lane: LaneId; tab: TabId; ref: ElementRef }; out: Inspected }
  screenshot: { in: { profile: ProfileKey; lane: LaneId; tab: TabId }; out: TabInfo }
  /** What an agent may know of its tab's console and requests. */
  look: {
    /** `readable`: the websites whose answers the person agreed to let this agent read in this tab. */
    in: { profile: ProfileKey; lane: LaneId; tab: TabId; want: AgentLook; readable: readonly string[] }
    out: { tab: TabInfo; seen: AgentSeen }
  }
  /** For the person alone: headers and contents are in it. */
  devtools: { in: { profile: ProfileKey; tab: TabId; want: DevtoolsWant }; out: DevtoolsAnswer }
  /** What aina says to an `app_request`, with its content. null: nothing, and the request fails. */
  app_answer: { in: { profile: ProfileKey; ask: number; head: AppAnswer | null }; out: object }
  /** What aina says to a `site_request`: this once, or no. */
  site_answer: { in: { profile: ProfileKey; ask: number; may: boolean }; out: object }
  /** Puts a tab in front of another in the row, or at the end. */
  move_tab: { in: { profile: ProfileKey; tab: TabId; before: TabId | null }; out: object }
  /** `lane` null: whoever's it is. */
  close_tab: { in: { profile: ProfileKey; lane: LaneId | null; tab: TabId }; out: object }
  close_lane: { in: { profile: ProfileKey; lane: LaneId }; out: object }
  /** Stops whatever the lane is in the middle of. `human`: a person takes over, and pages may ask them things. */
  interrupt: { in: { profile: ProfileKey; lane: LaneId; human: boolean }; out: object }
  /** The person gives the lane back: whatever is filled in on its pages is theirs and stays hidden. */
  seal: { in: { profile: ProfileKey; lane: LaneId }; out: object }
  /** Keeps a browser open that nobody is using right now. */
  touch: { in: { profile: ProfileKey }; out: object }
  /** `light`: as `pace` would have it. */
  watch: { in: { profile: ProfileKey; tab: TabId; light?: boolean }; out: object }
  /** Lighter pictures of a tab for screens that cannot keep up, or full ones again. */
  pace: { in: { profile: ProfileKey; tab: TabId; light: boolean }; out: object }
  unwatch: { in: { profile: ProfileKey; tab: TabId }; out: object }
  /**
   * A picture for one watching person, a JPEG, made into the next one of a film of theirs (film.ts). `key` null:
   * there is no film, and the JPEG is what to show.
   */
  film: { in: { viewer: string }; out: { key: boolean | null } }
  /** Nobody looks at that film any more: its place on the graphics card is free again. */
  film_end: { in: { viewer: string }; out: object }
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
  /** Text in the page and the frames on it. `stop` takes the marks away. */
  find: { in: { profile: ProfileKey; tab: TabId; text: string; step: FindStep }; out: Found }
  /** How large the site in this tab is shown, from now on. */
  zoom: { in: { profile: ProfileKey; tab: TabId; zoom: number }; out: object }
  /** The picture itself is the body, empty when there is none. */
  icon: { in: { profile: ProfileKey; icon: string }; out: object }
  /** The sites of a new tab. None of the six starts a browser. */
  sites: { in: { profile: ProfileKey }; out: Sites }
  set_site: { in: { profile: ProfileKey; url: string; to: SiteChange }; out: Sites }
  /** Newest first, a part at a time: `before` is what the part before answered as `next`. */
  history: {
    in: { profile: ProfileKey; find: string; before: number | null }
    out: { items: readonly Visit[]; next: number | null }
  }
  /** The pages offered for what is typed into the address, the likeliest first. */
  suggest: { in: { profile: ProfileKey; typed: string }; out: { items: readonly Suggestion[] } }
  /** Takes one address out of the history, or with null all of it. */
  forget_history: { in: { profile: ProfileKey; url: string | null }; out: object }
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
  /**
   * A page made into a PDF (print.ts), in a Chromium of its own that belongs to no profile. The id is the
   * program's and names nothing but that job. `busy` when too many wait.
   */
  print_start: { in: object; out: { id: string } }
  /** Adds the request's body to the page (`at` null), or to a picture (`p/<number>`) or font (`f/<number>`). */
  print_put: { in: { id: string; at: string | null; type: string }; out: object }
  /** Prints. The page asks for a file that was put as `/<at>` and for nothing else. */
  print_run: { in: { id: string }; out: { size: number } }
  /** Reads the PDF from `offset`; an empty body is its end. */
  print_take: { in: { id: string; offset: number }; out: object }
  print_drop: { in: { id: string }; out: object }
}
export type RequestName = keyof Requests

export type Events = {
  tabs: { profile: ProfileKey; running: boolean; tabs: readonly TabInfo[] }
  /** `age`: milliseconds since the page drew it. */
  frame: { profile: ProfileKey; tab: TabId; width: number; height: number; dots: Dots; age: number }
  /** The developer tools of a tab have something new for the person who has them open. */
  devtools: { profile: ProfileKey; tab: TabId }
  /** A page an agent made asks its own address for something. Its content comes with it. */
  app_request: { profile: ProfileKey; ask: number; app: string; request: AppRequest }
  /** A page an agent made asks for something of a site outside. */
  site_request: { profile: ProfileKey; ask: number; app: string; wish: SiteWish }
  /** What the person's pointer is over. */
  under: { profile: ProfileKey; tab: TabId } & Under
  /** Where an agent is about to press, in the page's CSS pixels. */
  point: { profile: ProfileKey; tab: TabId; x: number; y: number }
  /** The page asks the person watching: an alert, a question, or which file. Only while they are in control. */
  dialog: { profile: ProfileKey; tab: TabId; kind: 'alert' | 'confirm' | 'prompt'; message: string; preset: string }
  chooser: { profile: ProfileKey; tab: TabId; multiple: boolean }
  download: {
    profile: ProfileKey
    lane: LaneId
    tab: TabId
    /** The ticket of a tab with a page an agent made. */
    app: string | null
    id: string
    name: string
    size: number
    state: 'started' | 'finished' | 'failed' | 'too_big'
  }
  stopped: { profile: ProfileKey; why: 'crashed' | 'memory' | 'idle' }
}
export type EventName = keyof Events

export type ToBrowser = Asked<Requests>
export type BrowserEvent = EventOf<Events>
