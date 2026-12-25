/**
 * What the developer tools of a tab say, to the person and to an agent. The two are different types on
 * purpose: headers, cookies and what a page sent to a website have no field in what an agent is given.
 */

import type { ConsoleLevel } from '../core/browse'

export type Level = ConsoleLevel

/** A piece of a console line. Pieces are shown one after another; what separates two is in their text. */
export type Piece = {
  readonly text: string
  readonly kind: 'text' | 'string' | 'number' | 'word' | 'object' | 'error'
  /** What it can be opened by, while the page still has it. */
  readonly ref: number | null
}
/** Where it comes from when that is not the page itself. */
export type From = { readonly kind: 'frame' | 'worker'; readonly name: string }

/**
 * `n` names an entry for as long as the log lives. `seq` rises over the whole log with every change, so
 * "what is new since" is one number. `page` counts the pages the tab went through.
 */
type Entry = {
  readonly n: number
  readonly seq: number
  readonly page: number
  readonly at: number
  readonly from: From | null
}
export type ConsoleEntry = Entry & {
  /**
   * `browser`: said by Chromium, not by the page. `cleared`: the page called console.clear(). A `result`
   * without pieces never came: the code ran for too long, or the page went away.
   */
  readonly type: 'message' | 'exception' | 'browser' | 'command' | 'result' | 'cleared'
  readonly level: Level
  readonly pieces: readonly Piece[]
  /** How many times in a row. */
  readonly times: number
  readonly depth: number
  /** `https://…/app.js:12:3` */
  readonly source: string | null
  readonly stack: readonly string[]
}
export type RequestEntry = Entry & {
  readonly method: string
  readonly url: string
  /** Chromium's own word for what asked: Document, Script, Fetch, WebSocket… */
  readonly type: string
  readonly status: number | null
  readonly mime: string
  /** Bytes that came over the network. */
  readonly size: number | null
  readonly cached: boolean
  readonly ms: number | null
  readonly state: 'pending' | 'done' | 'failed'
  /** Why it failed, as `net::ERR_…`. */
  readonly failure: string | null
}

export type Header = readonly [name: string, value: string]
export type RequestDetail = {
  readonly requestHeaders: readonly Header[]
  readonly responseHeaders: readonly Header[]
  readonly statusText: string
  /** From asking to the first byte of the answer. */
  readonly waitMs: number | null
}
/** `binary`: nothing to read, only how large it is. null: there is none, or it is no longer kept. */
export type Content = { readonly text: string; readonly cut: boolean } | { readonly binary: number } | null

export type Property = {
  readonly name: string
  readonly value: Piece
  /** Not the object's own data: its prototype, a map's entries, a private field. */
  readonly inner: boolean
}

export type Feed = {
  /** Changes when the log starts over: numbers of another log mean nothing in this one. */
  readonly log: string
  readonly page: number
  /** Ask for what comes after this next. */
  readonly seq: number
  /** Ask again at once: there is more. */
  readonly more: boolean
  /** The page said more than can be passed on, and some of it is missing. */
  readonly flooded: boolean
  /** Entries below these are gone. */
  readonly oldest: { readonly console: number; readonly requests: number }
  readonly console: readonly ConsoleEntry[]
  readonly requests: readonly RequestEntry[]
}

/** What the person's panel asks. */
export type DevtoolsWant =
  /** Starts collecting if nothing had yet. */
  | { readonly kind: 'feed'; readonly log: string | null; readonly since: number }
  | { readonly kind: 'close' }
  | { readonly kind: 'expand'; readonly ref: number }
  | { readonly kind: 'detail'; readonly n: number }
  | { readonly kind: 'content'; readonly n: number }
  /** Runs code in the page. Only while the person is in control. */
  | { readonly kind: 'run'; readonly code: string }
export type DevtoolsAnswer =
  | ({ readonly kind: 'feed' } & Feed)
  | { readonly kind: 'properties'; readonly properties: readonly Property[]; readonly more: number }
  | ({ readonly kind: 'detail' } & RequestDetail)
  | { readonly kind: 'content'; readonly request: Content; readonly response: Content }
  | { readonly kind: 'done' }
  /** What was asked about is not there any more. */
  | { readonly kind: 'gone' }

/** What an agent asks about a tab of its own. */
export type AgentLook = {
  readonly show: 'console' | 'network' | 'request'
  /** For `request`: which one, by its number in the list. */
  readonly request: number | null
  /** This and worse. A request that failed, or was answered with 400 and up, is an error; others are info. */
  readonly level: Level
  readonly contains: string
  /** null: what the page that is open now has said and asked for. */
  readonly since: number | null
  /** How long to wait for something to show, when there is nothing yet. */
  readonly waitMs: number
}
export type AgentLine = {
  readonly n: number
  readonly type: ConsoleEntry['type']
  readonly level: Level
  readonly text: string
  readonly times: number
  readonly source: string | null
  readonly stack: readonly string[]
  readonly from: From | null
}
/** A request as an agent may know it: of its address, the names of the parameters but not their values. */
export type AgentRequest = Pick<
  RequestEntry,
  'n' | 'method' | 'url' | 'type' | 'status' | 'mime' | 'size' | 'cached' | 'ms' | 'state' | 'failure' | 'from'
>
export type AgentSeen = {
  readonly latest: number
  /** Collecting began with this very question, so requests from before it are not there. */
  readonly fresh: boolean
  /** Older ones that matched and did not fit. */
  readonly omitted: number
  readonly flooded: boolean
  readonly lines: readonly AgentLine[]
  readonly requests: readonly AgentRequest[]
  /** For `request`: where the one asked about went, as `https://host`. null: to no website, or there is none. */
  readonly origin: string | null
  /** For `request`. null: nothing of it may be read. */
  readonly contents: AgentContents | null
}
export type AgentContents =
  /** Between a page an agent made and its own address. */
  | { readonly of: 'app'; readonly request: Content; readonly response: Content }
  /** Of a website the person agreed to for this tab. What the page sent there is never given. */
  | { readonly of: 'site'; readonly response: Content }
