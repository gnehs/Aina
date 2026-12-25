/**
 * One agent action on one page. A press is judged by what is really under the pointer, not by what the
 * agent asked for, so a button laid over a harmless link is still the button.
 */
import type { TabSize } from '../core/browse'
import type { Page, Tab } from './chrome'
import type { Contents } from './contents'
import type { Place } from './frames'
import type { Sending } from './press-guard'
import { type AgentAction, BrowserFailure, type ElementRef, type Inspected, type Pass } from './protocol'
import { isChallenge, keyOf } from './reading'
import { type Judged, script } from './script'

type Scene = {
  readonly tab: Tab
  readonly page: Page
  readonly signal: AbortSignal
  readonly refOf: (p: Place) => ElementRef
  readonly contents: Contents
  readonly onPoint: (x: number, y: number) => void
  readonly layOut: (as: TabSize) => Promise<void>
}
type Done = { readonly blocked: Inspected } | { readonly blocked: null; readonly label: string }

/** Called before every step that touches the page. */
const step = (s: Scene) => {
  if (s.signal.aborted) throw new BrowserFailure('interrupted')
}

function placeOf(s: Scene, ref: ElementRef): Place {
  const p = s.tab.refs.get(ref)
  if (!p) throw new BrowserFailure('stale_ref', ref)
  return p
}

async function scrollTo(s: Scene, p: Place) {
  const { session } = await s.page.frames.find(p.frame)
  await s.page.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: p.node }, session).catch(() => undefined)
}

/**
 * What shows of the page, in its own pixels. A phone shows a page that is wider than it at a smaller `scale`,
 * and a page may ask for a larger one, and then starts somewhere inside what is laid out.
 */
async function shownOf(s: Scene) {
  const { cssVisualViewport } = await s.page.send('Page.getLayoutMetrics')
  return cssVisualViewport as {
    readonly offsetX: number
    readonly offsetY: number
    readonly pageX: number
    readonly pageY: number
    readonly clientWidth: number
    readonly clientHeight: number
    readonly scale: number
  }
}
type Shown = Awaited<ReturnType<typeof shownOf>>

/** The element's place in what is laid out, scrolled into view and really on top there. */
async function reach(s: Scene, p: Place): Promise<{ x: number; y: number; hit: Place }> {
  await scrollTo(s, p)
  const at = await s.page.frames.call<{ x: number; y: number } | null>(p, script.point)
  if (!at) throw new BrowserFailure('not_visible')
  const all = await s.page.frames.list()
  const frame = all.find((f) => f.id === p.frame)
  if (!frame) throw new BrowserFailure('stale_ref')
  const { x, y } = await s.page.frames.onPage(frame, all, at)
  const hit = await s.page.frames.at(x, y)
  const same = hit.frame === p.frame && (await s.page.frames.call<boolean>(p, script.related, [], hit))
  if (!same) throw new BrowserFailure('covered', (await s.page.frames.call<{ label: string }>(hit, script.label)).label)
  return { x, y, hit }
}

async function refuseChallenge(s: Scene, p: Place) {
  const all = await s.page.frames.list()
  const inside = all.find((f) => f.id === p.frame)
  if (inside && isChallenge(inside.url)) throw new BrowserFailure('captcha')
  for (const f of all) {
    if (f.parent !== p.frame || !isChallenge(f.url)) continue
    const parent = all.find((x) => x.id === f.parent)
    if (parent && (await s.page.frames.owner(f, parent)).node === p.node) throw new BrowserFailure('captcha')
  }
}

const inspected = (s: Scene, p: Place, j: Judged): Inspected => ({
  ref: s.refOf(p),
  label: j.label,
  guard: s.tab.app?.readOnly ? null : j.guard,
  url: s.tab.url,
  origin: null,
  fingerprint: j.fingerprint,
})
/** Where the field is, as its own frame has it. A page an agent made is no site. */
const originOf = (s: Scene, p: Place) => (s.tab.app ? null : s.page.frames.call<string | null>(p, script.origin))

/** null when the press may go ahead. */
function guard(i: Inspected, pass: Pass | null): Inspected | null {
  if (pass) {
    if (pass.ref === i.ref && pass.fingerprint === i.fingerprint) return null
    throw new BrowserFailure('approval_changed', i.label)
  }
  return i.guard ? i : null
}

/** Nothing a page that only reads can do needs a yes. */
const unguarded = (s: Scene) => s.tab.app?.readOnly === true

/**
 * Presses, and says what that would have done if it reached something else than was judged and that needs a yes.
 * The page has not heard of it then. `approvedFor`: by which key, or a click, what was judged may be pressed.
 */
async function guarded(
  s: Scene,
  judged: Place,
  approvedFor: string | null,
  press: (sending: Sending) => Promise<void>,
) {
  if (unguarded(s)) {
    await press((send) => {
      step(s)
      return send()
    })
    return null
  }
  const held = await s.page.guard.during(async (sending) => {
    await s.page.frames.call(judged, script.expect, [approvedFor])
    await press((send) => {
      step(s)
      return sending(send)
    })
  })
  if (!held) return null
  // Something that nobody looked at came in between.
  if (!held.judged.guard) throw new BrowserFailure('covered', held.judged.label)
  if (approvedFor) throw new BrowserFailure('approval_changed', held.judged.label)
  return inspected(s, held.place, held.judged)
}

/**
 * The guard does not see into a closed shadow root unless it is given what is there. Without that nothing goes
 * on, but for what the page put in place of it meanwhile there is another try.
 */
async function lookAgain(s: Scene, find: () => Promise<Place>): Promise<void> {
  if (unguarded(s)) return
  const look = async () => s.page.frames.call<void>(await find(), script.expect)
  await look().catch(async (e) => {
    if (e instanceof BrowserFailure && e.code === 'timeout') throw e
    await look()
  })
}

const interrupted = (s: Scene) =>
  new Promise<never>((_, reject) => {
    const stop = () => reject(new BrowserFailure('interrupted'))
    if (s.signal.aborted) stop()
    else s.signal.addEventListener('abort', stop, { once: true })
  })

/** The nearest whole pixel of the document, which is all that can be judged, in what is laid out. */
const whole = (at: number, page: number, offset: number) => Math.round(at - offset + page) - page + offset

/**
 * Chromium counts a press from where what shows begins, in the page's pixels. A mouse also on a phone: a touch
 * goes to the nearest thing that can be pressed, and to what is there once the finger is up, and neither has to
 * be what was judged.
 */
async function pressAt(
  s: Scene,
  laidOut: { x: number; y: number },
  shown: Shown,
  judged: Place,
  pass: Pass | null,
): Promise<Inspected | null> {
  // A hair inside it, so that no rounding on the way puts the press on the pixel before.
  const [x, y] = [laidOut.x + 0.01 - shown.offsetX, laidOut.y + 0.01 - shown.offsetY]
  s.onPoint(x * shown.scale, y * shown.scale)
  const mouse = (type: string, more: object = {}) =>
    s.page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...more })
  const look = () => lookAgain(s, () => s.page.frames.at(laidOut.x, laidOut.y))
  return guarded(s, judged, pass && 'click', async (sending) => {
    await mouse('mouseMoved', { button: 'none', clickCount: 0 })
    await look()
    const down = sending(() => mouse('mousePressed', { buttons: 1 })).then(look)
    try {
      // Not once the page answers: by then a person who took over may hold the button down themselves.
      await Promise.race([down, interrupted(s)])
      step(s)
    } catch (e) {
      // Up again where nothing is, which presses nothing.
      void mouse('mouseReleased', { x: -1, y: -1 }).catch(() => undefined)
      throw e
    }
    await mouse('mouseReleased')
  })
}

/** What pressing this would do, or for a field, what Enter in it would send. */
export async function inspect(s: Scene, ref: ElementRef): Promise<Inspected> {
  const p = placeOf(s, ref)
  await refuseChallenge(s, p)
  if (await s.page.frames.call<boolean>(p, script.isField)) {
    return { ...inspected(s, p, await s.page.frames.call<Judged>(p, script.enter)), origin: await originOf(s, p) }
  }
  const { hit } = await reach(s, p)
  const judged = await s.page.frames.call<Judged>(hit, script.judge)
  return { ...inspected(s, p, judged), ref, origin: await originOf(s, p) }
}

async function click(s: Scene, ref: ElementRef, pass: Pass | null): Promise<Done> {
  const p = placeOf(s, ref)
  await refuseChallenge(s, p)
  const { x, y, hit } = await reach(s, p)
  const j = await s.page.frames.call<Judged>(hit, script.judge)
  const i = { ...inspected(s, p, j), ref }
  const blocked = guard(i, pass)
  if (blocked) return { blocked }
  const shown = await shownOf(s)
  step(s)
  const at = { x: whole(x, shown.pageX, shown.offsetX), y: whole(y, shown.pageY, shown.offsetY) }
  const held = await pressAt(s, at, shown, hit, pass)
  return held ? { blocked: held } : { blocked: null, label: j.label }
}

/** `picture`: where it is in a screenshot. */
async function clickAt(s: Scene, picture: { x: number; y: number }, pass: Pass | null): Promise<Done> {
  const shown = await shownOf(s)
  const at = {
    x: whole(picture.x / shown.scale + shown.offsetX, shown.pageX, shown.offsetX),
    y: whole(picture.y / shown.scale + shown.offsetY, shown.pageY, shown.offsetY),
  }
  const hit = await s.page.frames.at(at.x, at.y)
  await refuseChallenge(s, hit)
  const j = await s.page.frames.call<Judged>(hit, script.judge)
  const blocked = guard(inspected(s, hit, j), pass)
  if (blocked) return { blocked }
  step(s)
  const held = await pressAt(s, at, shown, hit, pass)
  return held ? { blocked: held } : { blocked: null, label: j.label }
}

async function type(s: Scene, ref: ElementRef, text: string, append: boolean): Promise<Done> {
  const p = placeOf(s, ref)
  await refuseChallenge(s, p)
  await scrollTo(s, p)
  const { label, secret } = await s.page.frames.call<{ label: string; secret: boolean }>(p, script.label)
  step(s)
  // Of what the agent may not read it changes no part: the page would show it what is left.
  if (!secret && s.tab.sealed.has(keyOf(p))) {
    if (append || !(await s.page.frames.call<boolean>(p, script.empty))) {
      throw new BrowserFailure('filled_field', label)
    }
    step(s)
  }
  const how = await s.page.frames.call<'secret' | 'not_editable' | 'value' | 'type'>(p, script.fill, [append])
  if (how === 'secret') throw new BrowserFailure('secret_field', label)
  if (how === 'not_editable') throw new BrowserFailure('not_editable', label)
  if (how === 'value') {
    if (!(await s.page.frames.call<boolean>(p, script.setValue, [text]))) throw new BrowserFailure('no_option', label)
    return { blocked: null, label }
  }
  step(s)
  if (text) await s.page.send('Input.insertText', { text })
  else if (!append) await key(s, 'Delete', 0)
  // What is in it now is the agent's own text.
  s.tab.sealed.delete(keyOf(p))
  return { blocked: null, label }
}

/**
 * What a person keeps, put in by Aina. The agent is told that it was, and never what. A page hears of it while it
 * is written and may say it anywhere at once, so it is known here, and the field sealed, before that.
 */
async function fill(s: Scene, a: Extract<AgentAction, { type: 'fill' }>): Promise<Done> {
  const p = placeOf(s, a.ref)
  if (s.tab.app) throw new BrowserFailure('other_site')
  await refuseChallenge(s, p)
  await scrollTo(s, p)
  const { label } = await s.page.frames.call<{ label: string }>(p, script.label)
  if (a.hidden) {
    s.contents.add(a.text)
    s.tab.sealed.add(keyOf(p))
  }
  step(s)
  const done = await s.page.frames.call<'ok' | 'not_editable' | 'other_site' | 'not_taken'>(p, script.put, [
    a.text,
    a.origin,
  ])
  if (done !== 'ok') throw new BrowserFailure(done, label)
  // A text the agent may read is all that is in it now.
  if (!a.hidden) s.tab.sealed.delete(keyOf(p))
  return { blocked: null, label }
}

async function select(s: Scene, ref: ElementRef, options: readonly string[]): Promise<Done> {
  const p = placeOf(s, ref)
  await scrollTo(s, p)
  const { label } = await s.page.frames.call<{ label: string }>(p, script.label)
  step(s)
  const r = await s.page.frames.call<{ ok: boolean; choices: string[] | null }>(p, script.choose, [options])
  if (!r.ok) throw new BrowserFailure(r.choices ? 'no_option' : 'not_editable', r.choices?.join('\n') ?? label)
  return { blocked: null, label }
}

/** Keys an agent may name, with what Chromium needs to know about each. */
const keys: Readonly<Record<string, readonly [code: string, keyCode: number, text?: string]>> = {
  Enter: ['Enter', 13, '\r'],
  Tab: ['Tab', 9],
  Escape: ['Escape', 27],
  Backspace: ['Backspace', 8],
  Delete: ['Delete', 46],
  ArrowUp: ['ArrowUp', 38],
  ArrowDown: ['ArrowDown', 40],
  ArrowLeft: ['ArrowLeft', 37],
  ArrowRight: ['ArrowRight', 39],
  Home: ['Home', 36],
  End: ['End', 35],
  PageUp: ['PageUp', 33],
  PageDown: ['PageDown', 34],
  Space: ['Space', 32, ' '],
}
export const keyNames = Object.keys(keys)
const modifierBits: Readonly<Record<string, number>> = { Alt: 1, Control: 2, Meta: 4, Shift: 8 }

/**
 * Select all and undo by the keys of any system. Chromium on macOS takes neither from a sent key alone,
 * and elsewhere it knows them by Control, whatever the keyboard in front of the person has.
 */
export function shortcut(key: string, modifiers: number): { modifiers: number; commands?: string[] } {
  if (!(modifiers & 6)) return { modifiers }
  if (process.platform !== 'darwin') return { modifiers: (modifiers & ~4) | 2 }
  const command = { a: 'selectAll', z: modifiers & 8 ? 'redo' : 'undo' }[key.toLowerCase()]
  return command ? { modifiers: (modifiers & ~2) | 4, commands: [command] } : { modifiers }
}

/** `look`: between what the page is told of one after the other, when any of it can press something. */
async function key(s: Scene, name: string, modifiers: number, look: (() => Promise<void>) | null = null) {
  const known = keys[name]
  const letter = /^[A-Za-z0-9]$/.test(name) ? name : null
  if (!known && !letter) throw new BrowserFailure('bad_key', name)
  const upper = (letter ?? '').toUpperCase()
  const [code, keyCode, said] = known ?? [
    /\d/.test(upper) ? `Digit${upper}` : `Key${upper}`,
    upper.charCodeAt(0),
    letter ?? '',
  ]
  const text = modifiers & ~8 ? undefined : said
  const event = {
    key: name === 'Space' ? ' ' : name,
    code,
    windowsVirtualKeyCode: keyCode,
    ...shortcut(name, modifiers),
  }
  const tell = (type: string, more: object = {}) => s.page.send('Input.dispatchKeyEvent', { ...event, type, ...more })
  if (!look) await tell(text ? 'keyDown' : 'rawKeyDown', text ? { text } : {})
  else {
    await tell('rawKeyDown')
    await look()
    if (text) await tell('char', { text })
    await look()
  }
  await tell('keyUp')
}

async function press(s: Scene, spec: string, pass: Pass | null): Promise<Done> {
  const parts = spec.split('+')
  const name = parts.pop() ?? ''
  const bits = parts.map((m) => modifierBits[m] ?? -1)
  if (bits.includes(-1)) throw new BrowserFailure('bad_key', spec)
  const modifiers = bits.reduce((a, b) => a | b, 0)
  // One clipboard for the whole browser: what the person copied, here or in a tab of their own, is on it.
  if (name.toLowerCase() === 'v' && modifiers & 6) throw new BrowserFailure('no_paste')
  const presses = name === 'Enter' || name === 'Space'
  const focused = await s.page.frames.active(script.active)
  await refuseChallenge(s, focused)
  // One letter less, and the page says the rest of what the agent may not read somewhere else.
  if (s.tab.sealed.has(keyOf(focused))) {
    const field = await s.page.frames.call<{ label: string; steps: boolean }>(focused, script.label)
    const leaves = field.steps ? /^(Tab|Enter|Escape)$/ : /^(Tab|Enter|Escape|ArrowUp|ArrowDown)$/
    if (!leaves.test(name) || modifiers & ~8) throw new BrowserFailure('filled_field', field.label)
  }
  if (presses) {
    const fn = name === 'Enter' ? script.enter : script.judge
    const j = await s.page.frames.call<Judged>(focused, fn)
    const blocked = guard(inspected(s, focused, j), pass)
    if (blocked) return { blocked }
  }
  const look = () => lookAgain(s, () => s.page.frames.active(script.active))
  const held = await guarded(s, focused, pass && name, async (sending) => {
    await sending(() => key(s, name, modifiers, presses ? look : null))
  })
  return held ? { blocked: held } : { blocked: null, label: spec }
}

async function scroll(s: Scene, ref: ElementRef | null, direction: 'up' | 'down'): Promise<Done> {
  const at = ref === null ? null : await reach(s, placeOf(s, ref))
  const { clientWidth, clientHeight, offsetX, offsetY } = await shownOf(s)
  const [x, y] = at ? [at.x - offsetX, at.y - offsetY] : [clientWidth / 2, clientHeight / 2]
  step(s)
  const deltaY = (direction === 'down' ? 1 : -1) * clientHeight * 0.8
  await s.page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY })
  return { blocked: null, label: '' }
}

/** The page before or after this one in the tab, if there is one. */
export async function entryBeside(page: Pick<Page, 'send'>, to: 'back' | 'forward'): Promise<number | null> {
  const { currentIndex, entries } = await page.send('Page.getNavigationHistory')
  const entry = (entries as { id: number; url: string }[])[Number(currentIndex) + (to === 'back' ? -1 : 1)]
  return entry && entry.url !== 'about:blank' ? entry.id : null
}

async function back(s: Scene): Promise<Done> {
  const entryId = await entryBeside(s.page, 'back')
  if (entryId === null) throw new BrowserFailure('unreachable', '')
  step(s)
  await s.page.send('Page.navigateToHistoryEntry', { entryId })
  return { blocked: null, label: '' }
}

function takeChooser(t: Tab) {
  const { chooser } = t
  t.chooser = null
  return chooser
}

/** Files go into the page's own file field: the one named, or the one its button opens. */
async function upload(s: Scene, ref: ElementRef, files: readonly string[], pass: Pass | null): Promise<Done> {
  let p = placeOf(s, ref)
  const { label } = await s.page.frames.call<{ label: string }>(p, script.label)
  if (!(await s.page.frames.call<boolean>(p, script.isFileInput))) {
    takeChooser(s.tab)
    const pressed = await click(s, ref, pass)
    if (pressed.blocked) return pressed
    let chooser = takeChooser(s.tab)
    for (let i = 0; i < 40 && !chooser; i++) {
      await new Promise((r) => setTimeout(r, 50))
      chooser = takeChooser(s.tab)
    }
    if (!chooser) throw new BrowserFailure('no_chooser', label)
    p = chooser.place
  }
  step(s)
  const { session } = await s.page.frames.find(p.frame)
  await s.page.send('DOM.setFileInputFiles', { files, backendNodeId: p.node }, session)
  return { blocked: null, label }
}

export async function act(s: Scene, a: AgentAction, pass: Pass | null, fileOf: (id: string) => string): Promise<Done> {
  step(s)
  switch (a.type) {
    case 'click':
      return click(s, a.ref, pass)
    case 'click_at':
      return clickAt(s, a, pass)
    case 'type':
      return type(s, a.ref, a.text, a.append)
    case 'fill':
      return fill(s, a)
    case 'select':
      return select(s, a.ref, a.options)
    case 'scroll':
      return scroll(s, a.ref, a.direction)
    case 'press':
      return press(s, a.key, pass)
    case 'back':
      return back(s)
    case 'reload':
      await s.page.send('Page.reload')
      return { blocked: null, label: '' }
    case 'resize':
      await s.layOut(a.size)
      return { blocked: null, label: a.size }
    case 'upload':
      return upload(s, a.ref, a.files.map(fileOf), pass)
  }
}
