/** What an agent is told about a tab's console and requests, as text. */
import { randomBytes } from 'node:crypto'
import type { AgentLine, AgentLook, AgentRequest, AgentSeen, Content, From } from '../browser/devtools-types'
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

const contentText = (title: string, c: Content) =>
  `${title}\n${c === null ? said.noContent : 'text' in c ? `${c.text}${c.cut ? `\n${said.cut}` : ''}` : said.binary(c.binary)}`

function linesOf(seen: AgentSeen, show: AgentLook['show']): string[] {
  if (show === 'console') return seen.lines.map(lineText)
  const list = seen.requests.map((r) => `${r.n} ${requestText(r)}`)
  if (show === 'network' || !seen.contents) return list
  const { contents } = seen
  const sent = contents.of === 'app' ? contentText(said.sent, contents.request) : `${said.sent}\n${said.sentWithheld}`
  return [...list, sent, contentText(said.answered, contents.response)]
}

/** `inSource` turns places in a page's build into places in its source. */
export function devtoolsText(seen: AgentSeen, want: AgentLook, inSource: (said: string) => string) {
  const network = want.show === 'network'
  const lines = linesOf(seen, want.show)
  const hints = [
    ...(network && seen.fresh ? [said.fresh] : []),
    // Only a website can be asked about.
    ...(seen.origin !== null && !seen.contents ? [said.contentsNotShown] : []),
    ...(seen.omitted ? [said.omitted(seen.omitted)] : []),
    ...(seen.flooded && !network ? [said.flooded] : []),
  ]
  return {
    notice: text.browser.outsideNotice,
    [want.show]: lines.length
      ? text.browser.outside(randomBytes(4).toString('hex'), inSource(lines.join('\n')))
      : said.nothing,
    latest: seen.latest,
    ...(hints.length ? { hint: hints.join('\n') } : {}),
  }
}
