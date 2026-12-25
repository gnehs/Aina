/**
 * What aina and the terminal program say to each other over their Unix socket (programs/wire.ts). The
 * program knows projects by id only: who may do what is decided in aina before anything is asked here.
 */
import type { OpenedAddress, Refusal } from '../core/reach'
import type { GivenSettings } from '../core/settings'
import type { Told } from '../programs/config'
import { type Asked, type EventOf, ProgramFailure } from '../programs/wire'
import type { CheckedOut } from './checkout'

/** What a project's commands may connect to. */
export type Rules = {
  /** `github.com`, `*.pypi.org` or `example.com:8443`. */
  readonly sites: readonly string[]
  /** Those of the opened addresses this project was allowed. */
  readonly opened: readonly OpenedAddress[]
}

export type Why =
  | 'exited'
  /** A person or an agent stopped it. */
  | 'stopped'
  | 'timeout'
  | 'memory'
  | 'disk'
  | 'idle'
  /** Something else ended it: the program restarted, or the system did. */
  | 'lost'

export type CommandInfo = {
  readonly id: string
  readonly kind: 'command' | 'shell'
  readonly text: string
  /** aina's own note of who started it and why, given back as it was. */
  readonly tag: string
  readonly startedAt: string
  /** null while it runs. */
  readonly end: { readonly at: string; readonly code: number | null; readonly why: Why } | null
  /** How much it has written so far, in bytes. */
  readonly written: number
}
export type Limits = {
  readonly commands: number
  readonly processes: number
  readonly memoryMb: number
  readonly diskMb: number
  readonly idleMinutes: number
  readonly defaultMinutes: number
  readonly maxMinutes: number
}
export type Usage = { readonly memoryMb: number; readonly diskMb: number | null }

/** Why there is no terminal here. */
export type Problem =
  | 'system'
  /** The program may not change to another user, so projects could not be kept apart. */
  | 'no_users'
  | 'no_network'
  | 'not_apart'
  | 'missing_tools'
  /** It was told no address of Aina's, or one it cannot read, so it could not keep commands away from it. */
  | 'no_address'

type On = { readonly project: string }
/** `rulesAt` counts aina's readings of the rules: an earlier reading that arrives later changes nothing. */
type WithRules = { readonly rules: Rules; readonly rulesAt: number }
/** aina's own note of whom something runs for, given back as it was, and what their commits say. */
type Someone = { readonly tag: string; readonly author: Author }
export type Author = { readonly name: string; readonly email: string }
type OnCommand = On & { readonly id: string }
type OnSocket = On & { readonly socket: string }
type OnExchange = On & { readonly exchange: string }
type Empty = Record<never, never>

export type Requests = {
  hello: {
    in: Empty
    out: {
      readonly kind: 'linux' | 'macos'
      readonly problem: Problem | null
      readonly detail: string
      readonly limits: Limits
      /** What the program's own environment says of the settings. */
      readonly given: GivenSettings
    }
  }
  /**
   * The settings as an admin has them now. A project that is open keeps the memory, disk and processes it
   * was promised until it is next opened, unless the new limit is higher.
   */
  configure: { in: Told; out: Empty }
  /** Starts a command and answers at once. */
  run: {
    in: On & WithRules & Someone & { readonly text: string; readonly minutes: number | null }
    out: CommandInfo
  }
  /**
   * Sees to it that the project's repo is at ~/app, and there up to `head` if nothing stands in the way.
   * null: it only has to be there, and none of its files change.
   */
  checkout: {
    in: On & WithRules & Someone & { readonly head: string | null }
    /** `movedAt`: when it last went forward, for whomever that was. 0: never. */
    out: { readonly state: CheckedOut; readonly movedAt: number }
  }
  /** A shell a person types in. */
  shell: {
    in: On & WithRules & Someone & { readonly cols: number; readonly rows: number }
    out: CommandInfo
  }
  /** Answers when the command ends or the time is up. */
  wait: { in: OnCommand & { readonly ms: number }; out: CommandInfo }
  /** What was written from byte `from` on, at most `max`. `from` comes back later when that part is gone. */
  output: {
    in: OnCommand & { readonly from: number; readonly max: number }
    out: { readonly from: number; readonly written: number }
  }
  input: { in: OnCommand; out: Empty }
  resize: { in: OnCommand & { readonly cols: number; readonly rows: number }; out: Empty }
  stop: { in: OnCommand; out: CommandInfo }
  list: { in: On; out: { readonly commands: readonly CommandInfo[]; readonly usage: Usage } }
  /** New rules for a project that is running. Connections they do not cover end now. */
  rules: { in: On & WithRules; out: Empty }
  read_file: {
    in: On & { readonly path: string; readonly offset: number; readonly max: number }
    out: { readonly path: string; readonly size: number }
  }
  write_file: { in: On & { readonly path: string }; out: { readonly path: string; readonly size: number } }
  /** A file goes in or out in pieces, so a large one is never held whole. */
  put_start: { in: On & { readonly path: string; readonly size: number }; out: { readonly transfer: string } }
  put_piece: { in: { readonly transfer: string }; out: Empty }
  put_end: { in: { readonly transfer: string }; out: { readonly path: string } }
  take_start: {
    in: On & { readonly path: string }
    out: { readonly transfer: string; readonly path: string; readonly size: number }
  }
  take_piece: { in: { readonly transfer: string }; out: { readonly last: boolean } }
  drop_transfer: { in: { readonly transfer: string }; out: Empty }
  /** The next piece of what a command sends through the door (door.ts). */
  door_take: { in: OnExchange; out: { readonly last: boolean } }
  /** `note` is for whoever reads the command's output: not every program says why it was refused. */
  door_answer: {
    in: OnExchange & { readonly status: number; readonly type: string; readonly note: string | null }
    out: Empty
  }
  /** Answers once the command has taken it. The last one ends the answer. */
  door_give: { in: OnExchange & { readonly last: boolean }; out: Empty }
  /** Leaves the answer unfinished. */
  door_drop: { in: OnExchange; out: Empty }
  /** What the server an app is developed with says to a GET. */
  dev_get: {
    in: On & { readonly id: string; readonly path: string; readonly accept: string }
    out: { readonly status: number; readonly type: string; readonly lasting: boolean }
  }
  /** Whoever asked that is gone. */
  dev_drop: { in: On & { readonly id: string }; out: Empty }
  /** Listens to that server for updates. `socket` is a name for it, new each time, so none is told before it is known. */
  dev_open: { in: OnSocket & { readonly path: string; readonly protocol: string }; out: Empty }
  dev_send: { in: OnSocket & { readonly data: string }; out: Empty }
  dev_close: { in: OnSocket; out: Empty }
  /** Ends everything of a project. What it wrote stays readable. */
  stop_project: { in: On; out: Empty }
  /** Projects someone is looking at: they are not idle. */
  watched: { in: { readonly projects: readonly string[] }; out: Empty }
  /**
   * What a project's working folder takes on the disk, 0 when it has none. The project is not opened by asking,
   * and nothing is made for it: only this program may read the folder (docs/decisions/67-storage-usage.md).
   */
  folder_size: { in: On; out: { readonly bytes: number } }
  /** How much of that is packages the next command brings back (decision 74). 0 when there is nothing to clear. */
  clearable: { in: On; out: { readonly bytes: number } }
  /** Clears them. `busy`: something runs there, so nothing was. It may still be deleting when this answers. */
  clear: { in: On; out: { readonly bytes: number; readonly busy: boolean } }
  /** Deletes the working folder of every project not named. */
  keep: { in: { readonly projects: readonly string[] }; out: { readonly deleted: number } }
}
export type RequestName = keyof Requests

export type Events = {
  /** There is more to read. At most one for each command in a few milliseconds. */
  output: OnCommand & { readonly written: number }
  /** A command started or ended. */
  command: On & { readonly command: CommandInfo }
  refused: On & { readonly host: string; readonly port: number; readonly why: Refusal }
  usage: On & Usage
  dev_said: OnSocket & { readonly data: string }
  dev_gone: OnSocket
  /** A command's git asks for its project's repo (door.ts). `tag` is that command's. */
  git: OnExchange & {
    readonly tag: string
    readonly method: string
    readonly path: string
    readonly search: string
    readonly headers: Readonly<Record<string, string>>
  }
  /** A command's pnpm asks for a package. `path` is still encoded. */
  npm: OnExchange & { readonly tag: string; readonly path: string; readonly accept: string | null }
}
export type EventName = keyof Events
export type ToTerminal = Asked<Requests>
export type TerminalEvent = EventOf<Events>

export type FailureCode =
  | 'not_ready'
  | 'busy'
  | 'unknown_command'
  | 'ended'
  /** Everything in the project was stopped before it could start. */
  | 'stopped'
  | 'disk_full'
  | 'no_file'
  | 'outside'
  | 'not_a_file'
  | 'not_allowed'
  | 'unknown_transfer'
  /** Nothing in the project answers at the port apps are developed at. */
  | 'no_server'
  | 'timeout'
  /** More than one message between aina and the program holds. */
  | 'too_large'
  /** The program itself is gone, or something it needs is. */
  | 'crashed'
  | 'internal'

export class TerminalFailure extends ProgramFailure<FailureCode> {}
