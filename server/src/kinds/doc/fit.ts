/**
 * Blocks out of a file someone brings in, made to fit what a doc can hold (blocks.ts). An agent's edit
 * that does not fit is refused, so the agent can write it another way; a file cannot be, so here it is
 * cut to size and what that cost is counted.
 */
import { ulid } from '../../core/ids'
import { checkBlock, type DocBlock, isSafeHref, LIST_TYPES, MAX_START, parseFileUrl } from './blocks'

export type Unfit = 'look' | 'link' | 'image' | 'media' | 'mergedCells' | 'block'
export type Fitted = { readonly blocks: DocBlock[]; readonly unfit: { readonly [K in Unfit]?: number } }

type Style = { bold?: true; italic?: true; strike?: true; code?: true }
type Words = { type: 'text'; text: string; styles: Style }
type Inline = Words | { type: 'link'; href: string; content: Words[] }
type Draft = {
  id: string
  type: string
  props: Record<string, unknown>
  content?: unknown
  children: Draft[]
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const sameLook = (a: Words, b: Words) => kept.every((k) => a.styles[k] === b.styles[k])
/**
 * Neighbours that look the same as one. With a look taken off, what it marked is cut from the words around
 * it for nothing, and the editor would join them on opening the doc: a change nobody made.
 */
function joined<T extends Inline>(runs: readonly T[]): T[] {
  const out: T[] = []
  for (const run of runs) {
    const last = out.at(-1)
    if (last?.type === 'text' && run.type === 'text' && sameLook(last, run))
      out[out.length - 1] = { ...last, text: last.text + run.text }
    else out.push(run)
  }
  return out
}
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObject) : [])
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

const colour = { textColor: 'default', backgroundColor: 'default' }
const textProps = { ...colour, textAlignment: 'left' }
const kept = ['bold', 'italic', 'strike', 'code'] as const
/** Levels of list below the first, as blocks.ts allows. */
const maxDepth = 6
const maxParagraph = 20_000

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is taken out.
const clean = (s: string) => s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
const oneLine = (s: string) => clean(s).replace(/\s+/g, ' ').trim().slice(0, 500)

/**
 * `images` gives the address a picture taken out of the file is stored at. A picture that is not in it and
 * not on the web was beside the file on someone's disk. One on the web becomes a link: a doc shows
 * pictures of the library only.
 */
export function fitBlocks(loose: readonly unknown[], images: Readonly<Record<string, string>>): Fitted {
  const unfit: { [K in Unfit]?: number } = {}
  const lose = (what: Unfit) => {
    unfit[what] = (unfit[what] ?? 0) + 1
  }
  const draft = (type: string, props: Record<string, unknown>, content?: unknown): Draft => ({
    id: ulid(),
    type,
    props,
    ...(content === undefined ? {} : { content }),
    children: [],
  })
  const paragraph = (content: Inline[]) => draft('paragraph', textProps, content)

  function words(item: Record<string, unknown>): Words[] {
    const text = clean(str(item.text))
    if (text === '') return []
    const given = isObject(item.styles) ? item.styles : {}
    const styles: Style = {}
    for (const k of kept) if (given[k] === true) styles[k] = true
    if (Object.entries(given).some(([k, v]) => v && v !== 'default' && !(k in styles))) lose('look')
    return [{ type: 'text', text, styles }]
  }

  function inline(content: unknown): Inline[] {
    const runs = list(content).flatMap((item): Inline[] => {
      if (item.type !== 'link') return words(item)
      const inner = joined(list(item.content).flatMap(words))
      if (inner.length === 0) return []
      const href = str(item.href)
      if (isSafeHref(href)) return [{ type: 'link', href, content: inner }]
      lose('link')
      return inner
    })
    return joined(runs)
  }

  function table(content: unknown): Draft[] {
    const rows = list(isObject(content) ? content.rows : null)
    const grid: Inline[][][] = rows.map(() => [])
    for (const [r, row] of rows.entries()) {
      let c = 0
      for (const cell of Array.isArray(row.cells) ? row.cells : []) {
        while (grid[r]?.[c]) c++
        const props = isObject(cell) && isObject(cell.props) ? cell.props : {}
        const [down, across] = [Number(props.rowspan) || 1, Number(props.colspan) || 1]
        if (down > 1 || across > 1) lose('mergedCells')
        const own = inline(isObject(cell) ? cell.content : cell)
        for (let y = r; y < Math.min(rows.length, r + down); y++) {
          for (let x = c; x < c + Math.min(across, 200); x++) {
            const line = grid[y]
            if (line) line[x] = y === r && x === c ? own : []
          }
        }
        c += across
      }
    }
    const width = Math.min(200, Math.max(0, ...grid.map((row) => row.length)))
    if (width === 0) return []
    const headed = isObject(content) && Number(content.headerRows) > 0
    return tables(
      grid.map((row) => ({
        cells: Array.from({ length: width }, (_, x) => ({
          type: 'tableCell',
          content: row[x] ?? [],
          props: { colspan: 1, rowspan: 1, ...textProps },
        })),
      })),
      width,
      headed,
    )
  }

  /** A table too long for one block becomes several, each under the same first row. */
  function tables(rows: readonly { cells: unknown[] }[], width: number, headed: boolean): Draft[] {
    const whole = draft(
      'table',
      { textColor: 'default' },
      {
        type: 'tableContent',
        columnWidths: Array.from({ length: width }, () => null),
        ...(headed ? { headerRows: 1 } : {}),
        rows,
      },
    )
    const [first, ...rest] = rows
    if (!first || rest.length < 2 || checkBlock(whole).ok) return [whole]
    const half = Math.ceil(rest.length / 2)
    const again = structuredClone(first)
    return [
      ...tables([first, ...rest.slice(0, half)], width, headed),
      ...tables(headed ? [again, ...rest.slice(half)] : rest.slice(half), width, headed),
    ]
  }

  function media(props: Record<string, unknown>): Draft[] {
    const url = str(props.url)
    const name = oneLine(str(props.name) || str(props.caption) || url) || url
    if (name === '') return []
    lose('media')
    const shown: Words[] = [{ type: 'text', text: name, styles: {} }]
    return [paragraph(isSafeHref(url) ? [{ type: 'link', href: url, content: shown }] : shown)]
  }

  /** One of BlockNote's blocks as ours. What stood under one that cannot hold others comes after it. */
  function fit(block: Record<string, unknown>, depth: number): Draft[] {
    const props = isObject(block.props) ? block.props : {}
    if ([props.textColor, props.backgroundColor].some((c) => c && c !== 'default')) lose('look')
    const under = (d: number) => list(block.children).flatMap((c) => fit(c, d))
    switch (block.type) {
      case 'heading': {
        const level = Math.min(6, Math.max(1, Math.trunc(Number(props.level)) || 1))
        return [draft('heading', { ...textProps, level }, inline(block.content)), ...under(depth)]
      }
      case 'quote':
        return [draft('quote', colour, inline(block.content)), ...under(depth)]
      case 'codeBlock': {
        const language = /^[A-Za-z0-9+#._-]{0,32}$/.test(str(props.language)) ? str(props.language) : ''
        const code = inline(block.content).flatMap((w) => (w.type === 'text' ? [w.text] : w.content.map((x) => x.text)))
        const body = code.join('')
        return [
          draft('codeBlock', { language }, body ? [{ type: 'text', text: body, styles: {} }] : []),
          ...under(depth),
        ]
      }
      case 'divider':
        return [draft('divider', {})]
      case 'embed':
        return [draft('embed', props)]
      case 'table':
        return table(block.content)
      case 'image': {
        const url = images[str(props.url)] ?? str(props.url)
        const caption = oneLine(str(props.caption))
        const name = oneLine(str(props.name))
        if (parseFileUrl(url)) {
          return [draft('image', { textAlignment: 'left', backgroundColor: 'default', name, url, caption })]
        }
        lose('image')
        const web = /^https?:\/\//i.test(url) && isSafeHref(url)
        const words: Words[] = [{ type: 'text', text: caption || name || (web ? oneLine(url) : ''), styles: {} }]
        if (!words[0]?.text) return []
        return [paragraph(web ? [{ type: 'link', href: url, content: words }] : words)]
      }
      case 'file':
      case 'video':
      case 'audio':
        return media(props)
      case 'bulletListItem':
      case 'numberedListItem':
      case 'checkListItem':
      case 'toggleListItem': {
        const type = block.type === 'toggleListItem' ? 'bulletListItem' : block.type
        const start = Math.trunc(Number(props.start))
        // The line starts with a date, and stays the line it is.
        if (type === 'numberedListItem' && start > MAX_START) {
          const number: Words = { type: 'text', text: `${start}. `, styles: {} }
          return [paragraph(joined([number, ...inline(block.content)])), ...under(depth)]
        }
        const item = draft(
          type,
          {
            ...textProps,
            ...(type === 'checkListItem' ? { checked: props.checked === true } : {}),
            ...(type === 'numberedListItem' && start > 0 ? { start } : {}),
          },
          inline(block.content),
        )
        // Too deep, the items go on at the deepest level there is.
        if (depth >= maxDepth) return [item, ...under(depth)]
        const after: Draft[] = []
        for (const child of under(depth + 1)) {
          const holds =
            after.length === 0 && (LIST_TYPES.has(child.type) || ['paragraph', 'codeBlock'].includes(child.type))
          if (holds) item.children.push(child)
          else after.push(child)
        }
        return [item, ...after]
      }
      default:
        return [paragraph(inline(block.content)), ...under(depth)]
    }
  }

  const textOf = (d: Draft): string =>
    [...JSON.stringify(d.content ?? '').matchAll(/"text":("(?:[^"\\]|\\.)*")/g)]
      .map((m) => String(JSON.parse(m[1] ?? '""')))
      .join('') + d.children.map((c) => `\n${textOf(c)}`).join('')

  const blocks = loose.filter(isObject).flatMap((b) =>
    fit(b, 1).flatMap((d): DocBlock[] => {
      const r = checkBlock(d)
      if (r.ok) return [r.block]
      // Too long, or a shape nobody thought of: its words are kept.
      lose('block')
      const body = textOf(d)
      const parts: DocBlock[] = []
      for (let i = 0; i < body.length; i += maxParagraph) {
        const part = checkBlock(paragraph([{ type: 'text', text: body.slice(i, i + maxParagraph), styles: {} }]))
        if (part.ok) parts.push(part.block)
      }
      return parts
    }),
  )
  // BlockNote ends what it reads with an empty paragraph.
  while (blocks.length && isBlank(blocks.at(-1))) blocks.pop()
  return { blocks, unfit }
}

const isBlank = (b: DocBlock | undefined) => b?.type === 'paragraph' && b.content.length === 0

/** Plain text: a paragraph between blank lines, its line breaks kept. */
export const textBlocks = (body: string): unknown[] =>
  clean(body)
    .split(/\n[ \t]*\n+/)
    .map((s) => s.replace(/^\n+|\s+$/g, ''))
    .filter(Boolean)
    .map((text) => ({ type: 'paragraph', content: [{ type: 'text', text, styles: {} }] }))
