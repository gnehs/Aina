/** One place where a text changes: `put` goes in for what is between `start` and `end`. */
export type Change = { readonly start: number; readonly end: number; readonly put: string }

type Line = { readonly text: string; readonly at: number }

function linesOf(s: string): Line[] {
  let at = 0
  return s.split('\n').map((text) => {
    const line = { text, at }
    at += text.length + 1
    return line
  })
}

/** The lines that stand in the text once, by what they say. */
function once(lines: readonly Line[]): Map<string, Line> {
  const found = new Map<string, Line | null>()
  for (const line of lines) found.set(line.text, found.has(line.text) ? null : line)
  return new Map([...found].flatMap(([text, line]) => (line ? [[text, line] as const] : [])))
}

const splitsPair = (s: string, at: number) => /[\uDC00-\uDFFF]/.test(s.charAt(at))

/** What makes `was` into `now`, first to last: each place by itself, so what lies between two is left alone. */
export function changesIn(was: string, now: string): Change[] {
  const changes: Change[] = []
  const between = (from: number, to: number, nowFrom: number, nowTo: number) => {
    const [a, b] = [was.slice(from, to), now.slice(nowFrom, nowTo)]
    if (a === b) return
    const short = Math.min(a.length, b.length)
    let head = 0
    while (head < short && a[head] === b[head]) head++
    if (splitsPair(a, head) || splitsPair(b, head)) head--
    let back = 0
    while (back < short - head && a.at(-1 - back) === b.at(-1 - back)) back++
    if (splitsPair(a, a.length - back)) back--
    changes.push({ start: from + head, end: to - back, put: b.slice(head, b.length - back) })
  }
  // A line that stands once in both is the same line, unless it moved up past one already met.
  const there = once(linesOf(was))
  let [at, nowAt] = [0, 0]
  for (const line of once(linesOf(now)).values()) {
    const same = there.get(line.text)
    if (!same || same.at < at) continue
    between(at, same.at, nowAt, line.at)
    at = same.at + line.text.length
    nowAt = line.at + line.text.length
  }
  between(at, was.length, nowAt, now.length)
  return changes
}
