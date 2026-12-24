/** Makes what a command wrote cheap for an agent to read: no colours, no progress bars, no long repeats. */
import { text } from '../core/text'

export function cleanOutput(raw: string): string {
  const lines = Bun.stripANSI(raw)
    .replaceAll('\r\n', '\n')
    .split('\n')
    // A progress bar writes over its own line; only what is left standing counts.
    .map((l) => l.slice(l.lastIndexOf('\r') + 1).trimEnd())
  const out: string[] = []
  for (let i = 0; i < lines.length; ) {
    const line = lines[i] ?? ''
    let n = 1
    while (lines[i + n] === line) n++
    if (n > 3 && line) out.push(line, text.terminal.repeated(n - 1))
    else out.push(...lines.slice(i, i + (line ? n : 1)))
    i += n
  }
  return out.join('\n').trim()
}

/** The beginning and, more of it, the end: that is where errors and results are. */
export function shortened(all: string, max: number): { shown: string; omitted: boolean } {
  if (all.length <= max) return { shown: all, omitted: false }
  const head = all.slice(0, Math.floor(max / 3)).replace(/[^\n]*$/, '')
  const tail = all.slice(-Math.floor((max * 2) / 3)).replace(/^[^\n]*\n/, '')
  const left = all.length - head.length - tail.length
  return { shown: `${head}${text.terminal.omitted(left)}\n${tail}`, omitted: true }
}

const previewLines = 8
const previewColumns = 120

/** The last lines, as a card draws them. `cut`: it starts in the middle of a line. */
export function lastLines(raw: string, cut: boolean): string[] {
  const whole = cut ? raw.slice(raw.indexOf('\n') + 1) : raw
  // A shell takes back what was mistyped with a backspace.
  const typed: string[] = []
  for (const c of Bun.stripANSI(whole)) {
    if (c !== '\b') typed.push(c)
    else if (typed.at(-1) !== '\n') typed.pop()
  }
  return cleanOutput(typed.join(''))
    .split('\n')
    .map((l) => l.replace(/(?!\t)\p{Cc}/gu, '').slice(0, previewColumns))
    .slice(-previewLines)
}
