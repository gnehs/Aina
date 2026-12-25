/**
 * A page as an agent reads it: the accessibility tree as short indented lines, with a number on
 * everything that can be acted on. A few hundred tokens where a screenshot costs thousands, and the
 * numbers say exactly what to press.
 */
import type { Json } from './cdp'
import type { Contents } from './contents'
import { type Frame, type FrameId, type Frames, maxFrames, type Place } from './frames'
import type { ElementRef } from './protocol'
import { script } from './script'

type AxValue = { readonly value?: unknown }
type AxNode = {
  readonly nodeId: string
  readonly ignored: boolean
  readonly role?: AxValue
  readonly name?: AxValue
  readonly value?: AxValue
  readonly properties?: readonly { readonly name: string; readonly value: AxValue }[]
  readonly childIds?: readonly string[]
  readonly parentId?: string
  readonly backendDOMNodeId?: number
}

const pressable = new Set([
  ...['button', 'link', 'checkbox', 'radio', 'switch', 'slider', 'tab', 'menuitem', 'menuitemcheckbox'],
  ...['menuitemradio', 'option', 'treeitem', 'combobox', 'listbox', 'textbox', 'searchbox', 'spinbutton'],
  ...['DisclosureTriangle', 'PopUpButton', 'Date', 'DateTime', 'InputTime', 'ColorWell', 'gridcell', 'columnheader'],
])
/** Containers that say nothing by themselves. */
const silent = new Set([
  ...['generic', 'none', 'presentation', 'InlineTextBox', 'paragraph', 'LineBreak', 'LabelText', 'Section'],
  ...['LayoutTable', 'LayoutTableRow', 'LayoutTableCell', 'RootWebArea', 'ListMarker', 'group', 'rowgroup', 'form'],
])
const states = ['checked', 'pressed', 'expanded', 'selected', 'disabled', 'required', 'invalid', 'level'] as const

/** Challenges that exist to be answered by a person. The invisible kind asks nothing and is left alone. */
const challenge =
  /^https:\/\/([\w-]+\.)*(recaptcha\.net|hcaptcha\.com|challenges\.cloudflare\.com|arkoselabs\.com|funcaptcha\.com|geetest\.com)\/|^https:\/\/www\.google\.com\/recaptcha\//
export const isChallenge = (url: string) => challenge.test(url) && !/[?&]size=invisible/.test(url)

const text = (v: AxValue | undefined) => (typeof v?.value === 'string' ? v.value.replace(/\s+/g, ' ').trim() : '')
/** What a field shows of a password. */
const dots = /^[•●*]+$/

export const keyOf = (p: Place) => `${p.frame}:${p.node}`

export type Reader = {
  readonly send: (method: string, params: Json, session: string) => Promise<Json>
  readonly frames: Frames
  readonly refOf: (p: Place) => ElementRef
  /** Fields the person filled in while in control, or that Aina filled in with what the agent may not read. */
  readonly sealed: ReadonlySet<string>
  readonly contents: Contents
  /** Words for the lines that are this program's, not the page's. */
  readonly words: { readonly hidden: string; readonly captcha: string }
}

async function treeOf(r: Reader, f: Frame): Promise<{ byId: Map<string, AxNode>; root: AxNode | undefined }> {
  const { nodes } = await r.send('Accessibility.getFullAXTree', { frameId: f.id }, f.session)
  const list = nodes as AxNode[]
  return { byId: new Map(list.map((n) => [n.nodeId, n])), root: list.find((n) => n.parentId === undefined) }
}

const isEditable = (n: AxNode) => n.properties?.some((p) => p.name === 'editable') === true

export async function readPage(r: Reader): Promise<{ text: string; captcha: boolean }> {
  const all = (await r.frames.list()).slice(0, maxFrames)
  const lines: string[] = []
  let captcha = false
  /** Before it is quoted or cut, which would leave a part. */
  const said = (v: AxValue | undefined) => r.contents.redact(text(v))

  async function frame(f: Frame, depth: number): Promise<void> {
    const { byId, root } = await treeOf(r, f)
    const inner = new Map<number, Frame>()
    for (const c of all.filter((x) => x.parent === f.id)) {
      const holder = await r.frames.owner(c, f).catch(() => null)
      if (holder) inner.set(holder.node, c)
    }
    /** Text runs of one block join up on one line. */
    let run: string[] = []
    let runDepth = 0
    /** The name on the line just written: a label's text next to its field would only say it again. */
    let lastName = ''
    let lastText = ''
    const flush = () => {
      const line = run.join(' ').replace(/\s+/g, ' ').trim()
      run = []
      if (!line || line === lastName) return
      lines.push(`${'  '.repeat(runDepth)}${line}`)
      lastName = ''
      lastText = line
    }
    const visit = async (n: AxNode, d: number, named: string): Promise<void> => {
      const children = async (depth: number, name: string) => {
        for (const id of n.childIds ?? []) {
          const c = byId.get(id)
          if (c) await visit(c, depth, name)
        }
      }
      const role = text(n.role)
      if (role === 'InlineTextBox') return
      const held = n.backendDOMNodeId === undefined ? undefined : inner.get(n.backendDOMNodeId)
      if (held) {
        flush()
        if (isChallenge(held.url)) {
          captcha = true
          lines.push(`${'  '.repeat(d)}- ${r.words.captcha}`)
          return
        }
        lines.push(`${'  '.repeat(d)}- frame "${said(n.name)}"`)
        const before = lines.length
        await frame(held, d + 1).catch(() => undefined)
        if (lines.length === before) lines.pop()
        return
      }
      if (n.ignored) return children(d, named)
      const name = said(n.name)
      if (role === 'StaticText') {
        // A name already said once on the element's own line.
        if (name && !named.includes(name)) {
          if (!run.length) runDepth = d
          run.push(name)
        }
        return
      }
      const editableRoot = isEditable(n) && !(n.parentId !== undefined && isEditable(byId.get(n.parentId) ?? n))
      const act = n.backendDOMNodeId !== undefined && (pressable.has(role) || editableRoot)
      if (!act && silent.has(role)) {
        const block = role === 'paragraph' || role === 'form' || role === 'LayoutTableRow'
        if (block) flush()
        await children(d, named)
        if (block) flush()
        return
      }
      flush()
      const place: Place | null = n.backendDOMNodeId === undefined ? null : { frame: f.id, node: n.backendDOMNodeId }
      const parts = [`- ${role === 'generic' ? 'textbox' : role}`]
      if (name) parts.push(JSON.stringify(name))
      if (act && place) parts.push(`[${r.refOf(place)}]`)
      for (const p of n.properties ?? []) {
        if (!(states as readonly string[]).includes(p.name)) continue
        const v = p.value.value
        if (v === false || v === 'false' || v === undefined) continue
        parts.push(v === true || v === 'true' ? `(${p.name})` : `(${p.name}=${String(v)})`)
      }
      const value = text(n.value)
      const hide = place !== null && (r.sealed.has(keyOf(place)) || dots.test(value) || r.contents.is(value))
      const shown = hide ? r.words.hidden : JSON.stringify(r.contents.redact(value).slice(0, 500))
      if (value && value !== text(n.name)) parts.push(`= ${shown}`)
      if (act && name && name === lastText) lines.pop()
      lines.push(`${'  '.repeat(d)}${parts.join(' ')}`)
      lastName = act ? name : ''
      lastText = ''
      // What is inside a field is its value over again.
      if (hide || (editableRoot && role !== 'generic')) return
      if (role === 'combobox' && value) return
      await children(d + 1, name)
      flush()
    }
    if (root) await visit(root, depth, '')
    flush()
  }

  const top = all[0]
  if (top) await frame(top, 0)
  return { text: lines.join('\n'), captcha }
}

/** Every field with something in it, and the text of the password fields among them. */
export async function filledFields(r: Reader): Promise<{ places: Place[]; secrets: string[] }> {
  const places: Place[] = []
  const secrets: string[] = []
  for (const f of await r.frames.list()) {
    const tree = await treeOf(r, f).catch(() => null)
    for (const n of tree?.byId.values() ?? []) {
      if (n.backendDOMNodeId === undefined || !isEditable(n) || !text(n.value)) continue
      const place = { frame: f.id as FrameId, node: n.backendDOMNodeId }
      places.push(place)
      const secret = await r.frames.call<string>(place, script.secretValue).catch(() => '')
      if (secret) secrets.push(secret)
    }
  }
  return { places, secrets }
}
