/** Why a page did not open, for the person: from what the proxy turned away and from Chromium's own word for it. */

import { longest, type Trouble, type TroubleKind } from '../core/browse-view'
import type { Refusal } from '../core/reach'
import type { Unreachable } from '../programs/proxy'
import { cut } from './shown'

export type NoWay = Refusal | Unreachable
const byProxy: { readonly [W in NoWay]: TroubleKind } = {
  aina: 'refused_address',
  never: 'refused_address',
  not_listed: 'refused_address',
  not_opened: 'closed_address',
  stand_in: 'stand_in_address',
  no_name: 'no_name',
  no_answer: 'no_answer',
}

const byCode: readonly (readonly [RegExp, TroubleKind])[] = [
  [/^ERR_NAME_/, 'no_name'],
  [/TIMED_OUT/, 'timeout'],
  [/^ERR_CERT_/, 'certificate'],
  [/^ERR_(SSL|BAD_SSL)_/, 'secure'],
  [/^ERR_(CONNECTION|ADDRESS|TUNNEL_CONNECTION|EMPTY_RESPONSE|INTERNET|NETWORK|SOCKET)/, 'no_answer'],
]

/** Reads the name of the failure off the page Chromium shows in place of the one that did not open. */
export const codeInPage = `document.body?.innerText.match(/ERR_[A-Z0-9_]{1,50}|HTTP ERROR \\d{3}/)?.[0] ?? ''`

/** `host:port`, as the proxy names it. */
export function targetOf(url: string): string {
  const { hostname, protocol, port } = new URL(url)
  return `${hostname.replace(/^\[|\]$/g, '')}:${port || (protocol === 'https:' ? 443 : 80)}`
}

export const troubleFrom = (url: string, turnedAway: NoWay | null, code: string): Trouble => ({
  kind: turnedAway ? byProxy[turnedAway] : (byCode.find(([re]) => re.test(code))?.[1] ?? 'other'),
  url: cut(url, longest.url),
  code: turnedAway ? '' : cut(code, longest.code),
})

/** What the proxy did not let through or could not reach, newest last. */
export function createTurnedAway() {
  const all: { readonly target: string; readonly why: NoWay; readonly at: number }[] = []
  return {
    add(target: string, why: NoWay) {
      all.push({ target, why, at: Date.now() })
      if (all.length > 100) all.shift()
    },
    since: (at: number) => all.filter((x) => x.at >= at),
  }
}
