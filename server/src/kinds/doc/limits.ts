/**
 * What an agent's Markdown may look like before anything parses it. Counting lines costs nothing; the
 * parser takes seconds on a few thousand nested quotes and minutes on a table of two thousand rows. What
 * these let through and is slow all the same is stopped by the clock (markdown-worker.ts).
 */

import { text } from '../../core/text'

/** A whole long chapter fits; a whole book should be split. */
export const MAX_MARKDOWN = 200_000
export const MAX_LINES = 20_000
export const MAX_BLOCKS = 5_000
/** Quotes, lists and anything else that nests on one line. A list may be six deep. */
export const MAX_NESTING = 20
export const MAX_TABLE_ROWS = 500

const marker = /[ \t]*(?:>|(?:[-+*]|\d{1,9}[.)])(?=[ \t]))/y
const divider = /^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/
const fence = /^[ \t]*(`{3,}|~{3,})/

function nesting(line: string): number {
  let depth = 0
  marker.lastIndex = 0
  while (marker.test(line)) depth++
  return depth
}

/** Why this Markdown is not even parsed, or null. */
export function tooMuch(markdown: string): string | null {
  const t = text.doc.issues
  if (markdown.length > MAX_MARKDOWN) return t.markdownTooLong(MAX_MARKDOWN)
  const lines = markdown.split('\n')
  if (lines.length > MAX_LINES) return t.markdownTooManyLines(MAX_LINES)
  let blocks = 0
  let rows = 0
  let blank = true
  let open: string | null = null
  for (const line of lines) {
    const mark = fence.exec(line)?.[1]
    if (open !== null) {
      if (mark?.startsWith(open)) open = null
      continue
    }
    const depth = nesting(line)
    if (depth > MAX_NESTING && !divider.test(line)) return t.markdownTooDeep(MAX_NESTING)
    if (line.trim() !== '' && (blank || depth > 0) && ++blocks > MAX_BLOCKS) return t.markdownTooManyBlocks(MAX_BLOCKS)
    rows = line.includes('|') ? rows + 1 : 0
    if (rows > MAX_TABLE_ROWS) return t.markdownTableTooLong(MAX_TABLE_ROWS)
    blank = line.trim() === ''
    if (mark) open = mark
  }
  return null
}

/** One save's block JSON, all together. The editor sends a larger change in parts. */
export const MAX_SAVE = 5_000_000
