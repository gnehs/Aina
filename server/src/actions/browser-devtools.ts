/** What an agent is told about a tab's console and requests, as text. */
import { randomBytes } from 'node:crypto'
import type { AgentLine, AgentLook, AgentRequest, AgentSeen, From } from '../browser/devtools-types'
import { text } from '../core/text'

const said = text.browser.devtools

const fromText = (from: From | null) => (from ? ` ${said.from[from.kind](from.name)}` : '')

function lineText(l: AgentLine): string {
  const times = l.times > 1 ? ` ×${l.times}` : ''
  const source = l.source ? ` (${l.source})` : ''
  const words = l.type === 'cleared' ? said.cleared : l.text
  return [`[${l.level}] ${words}${times}${source}${fromText(l.from)}`, ...l.stack.map((s) => `    at ${s}`)].join('\n')
}

function requestText(r: AgentRequest): string {
  const outcome = r.state === 'failed' ? said.failed(r.failure ?? '') : (r.status ?? said.pending)
  const facts = [
    r.type,
    r.mime,
    r.cached ? said.cached : r.size === null ? '' : said.size(r.size),
    r.ms === null ? '' : `${Math.round(r.ms)} ms`,
  ]
  return `${r.method} ${r.url} ${outcome} ${facts.filter(Boolean).join(', ')}${fromText(r.from)}`
}

export function devtoolsText(seen: AgentSeen, want: AgentLook) {
  const network = want.show === 'network'
  const lines = network ? seen.requests.map(requestText) : seen.lines.map(lineText)
  const hints = [
    ...(network && seen.fresh ? [said.fresh] : []),
    ...(seen.omitted ? [said.omitted(seen.omitted)] : []),
    ...(seen.flooded && !network ? [said.flooded] : []),
  ]
  return {
    notice: text.browser.outsideNotice,
    [want.show]: lines.length ? text.browser.outside(randomBytes(4).toString('hex'), lines.join('\n')) : said.nothing,
    latest: seen.latest,
    ...(hints.length ? { hint: hints.join('\n') } : {}),
  }
}
