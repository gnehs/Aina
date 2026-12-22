/**
 * What runs inside a page, always in an isolated world: the page's own scripts can change the document
 * but not these functions. Kept as text because it never runs in this process.
 */
import { type GuardKind, longestSelection } from './protocol'

/**
 * Buttons that send something out, by what they say. Pictures without a name and odd wording get past
 * this, and every place that mentions it says so. Order matters: the first kind that matches names it.
 */
const guardWords: readonly (readonly [Exclude<GuardKind, 'submit'>, string])[] = [
  [
    'pay',
    '付款|付費|支付|結帳|結賬|買單|下單|下訂|訂購|購買|立即買|確認訂|完成訂|預訂|預定|訂房|訂位|轉帳|轉賬|匯款|儲值|捐款|刷卡|扣款|訂閱|\\b(pay|payment|purchase|buy|checkout|check out|place (your )?order|order now|complete order|book now|reserve|donate|transfer|subscribe)\\b',
  ],
  ['delete', '刪除|删除|移除|註銷|清空|取消訂|\\b(delete|remove|destroy|deactivate|unsubscribe|erase)\\b'],
  ['publish', '發布|發佈|发布|張貼|刊登|公開|貼文|發文|\\b(publish|post|tweet)\\b'],
  ['send', '送出|傳送|寄出|寄送|發送|发送|提交|回覆|留言|\\b(send|submit|reply|comment)\\b'],
  ['agree', '同意|接受|我已閱讀|\\b(agree|accept|consent)\\b'],
]
/** A form's button that only looks things up or turns the page. */
const harmless = '搜尋|搜索|查詢|篩選|下一步|上一步|下一頁|\\b(search|find|filter|look up|next|previous)\\b'

/** A field only the person fills in: passwords, one-time codes, card numbers. */
const secretAutofill = '(^|\\s)(current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp)'

const helpers = `
  const clean = (s) => String(s ?? '').replace(/\\s+/g, ' ').trim().slice(0, 120)
  const up = (el) => el.parentElement ?? (el.getRootNode() instanceof ShadowRoot ? el.getRootNode().host : null)
  const closest = (el, sel) => { for (let e = el; e; e = up(e)) if (e.matches(sel)) return e; return null }
  const asElement = (n) => n.nodeType === 1 ? n : n.parentElement ?? (n.getRootNode() instanceof ShadowRoot ? n.getRootNode().host : document.body)
  const controlOf = (el) => closest(el, 'button,a[href],input,select,textarea,summary,label,[role=button],[role=link],[role=menuitem],[role=checkbox],[role=switch],[role=option],[role=tab],[contenteditable],[onclick]') ?? el
  const nameOf = (el) => {
    const by = (el.getAttribute('aria-labelledby') ?? '').split(/\\s+/).filter(Boolean).map((id) => el.getRootNode().getElementById?.(id)?.innerText ?? '').join(' ')
    const button = el.localName === 'input' && /^(submit|button|reset|image)$/.test(el.type)
    return clean(el.getAttribute('aria-label')) || clean(by) || (button ? clean(el.value || el.alt || (el.type === 'submit' ? 'Submit' : '')) : '')
      || clean(el.labels?.[0]?.innerText) || clean(el.innerText) || clean(el.querySelector?.('img[alt],svg title')?.getAttribute?.('alt') ?? el.querySelector?.('svg title')?.textContent)
      || clean(el.getAttribute('title')) || clean(el.getAttribute('placeholder')) || clean(el.getAttribute('name')) || el.localName
  }
  const isSecret = (el) => el.localName === 'input' && (el.type === 'password' || new RegExp(${JSON.stringify(secretAutofill)}, 'i').test(el.autocomplete))
  const selected = () => {
    let e = document.activeElement; while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement
    if (e && /^(input|textarea)$/.test(e.localName)) {
      if (e.type === 'password') return ''
      try { const s = e.value.slice(e.selectionStart, e.selectionEnd); if (s) return s.slice(0, ${longestSelection}) } catch {}
    }
    return String(getSelection() ?? '').slice(0, ${longestSelection})
  }
  const isSubmit = (el) => (el.localName === 'button' && el.type === 'submit') || (el.localName === 'input' && /^(submit|image)$/.test(el.type))
  const words = ${JSON.stringify(guardWords)}.map(([kind, re]) => [kind, new RegExp(re, 'i')])
  /** Agreeing to cookies is part of reading most sites, and commits the person to nothing. */
  const aboutCookies = (el) => { for (let e = el, i = 0; e && i < 6; e = up(e), i++) { const t = e.textContent ?? ''; if (t.length > 3000) return false; if (/cookie/i.test(t)) return true } return false }
  const guardOf = (el) => {
    if (el.localName === 'a' && el.href && /^https?:/.test(el.href) && el.href.split('#')[0] !== location.href.split('#')[0] && !el.hasAttribute('onclick')) return null
    if (/^(textarea|select)$/.test(el.localName) || el.isContentEditable || (el.localName === 'input' && !/^(submit|button|image|reset|checkbox|radio)$/.test(el.type))) return null
    const said = [nameOf(el), el.getAttribute('title'), el.getAttribute('value')].map(clean).join(' ')
    for (const [kind, re] of words) if (re.test(said) && !(kind === 'agree' && aboutCookies(el))) return kind
    const form = isSubmit(el) ? el.form : null
    if (!form || new RegExp(${JSON.stringify(harmless)}, 'i').test(said)) return null
    if (closest(form, '[role=search]') || form.querySelector('input[type=search]')) return null
    const method = (el.getAttribute('formmethod') ?? form.getAttribute('method') ?? '').toLowerCase()
    return method === 'post' || !form.hasAttribute('action') ? 'submit' : null
  }
  const everything = function* (root) { for (const el of root.querySelectorAll('*')) { yield el; if (el.shadowRoot) yield* everything(el.shadowRoot) } }
  const fingerprint = (el) => {
    const parts = [location.href.split('#')[0], nameOf(el)]
    for (const f of everything(document)) {
      if (f.localName === 'input') parts.push(f.name, f.type, isSecret(f) ? f.value.length : /^(checkbox|radio)$/.test(f.type) ? f.checked : f.value)
      else if (f.localName === 'textarea') parts.push(f.name, f.value)
      else if (f.localName === 'select') parts.push(f.name, [...f.selectedOptions].map((o) => o.value).join())
      else if (f.hasAttribute('contenteditable')) parts.push(f.innerText)
    }
    let a = 0xdeadbeef, b = 0x41c6ce57
    for (const c of parts.join('\\u0001')) { const n = c.codePointAt(0); a = Math.imul(a ^ n, 2654435761); b = Math.imul(b ^ n, 1597334677) }
    return (a >>> 0).toString(36) + (b >>> 0).toString(36)
  }
  const isField = (el) => el.localName === 'textarea' || el.isContentEditable || (el.localName === 'input' && !/^(submit|button|image|reset|checkbox|radio|file|color|range)$/.test(el.type))
  const judged = (el) => ({ label: nameOf(el), role: el.getAttribute('role') ?? el.localName, guard: guardOf(el), fingerprint: fingerprint(el) })
  const enterOf = (el) => {
    if (!isField(el)) return judged(el)
    if (el.localName === 'input' && el.form) {
      const button = [...el.form.elements].find(isSubmit) ?? el.form.querySelector('button,input[type=image]')
      if (button) return judged(button)
      return { ...judged(el), guard: (el.form.getAttribute('method') ?? '').toLowerCase() === 'post' ? 'submit' : null }
    }
    const sends = [...everything(document)].find((e) => e.matches('button,[role=button],input[type=submit]') && /^(send|publish|submit)$/.test(guardOf(e) ?? ''))
    return el.localName === 'input' || !sends ? judged(el) : judged(sends)
  }
`

const inPage = (args: string, body: string) => `function(${args}) {${helpers}${body}}`

/** Each takes the element as `this`. */
export const script = {
  /** A point on the element that can be pressed, in its own frame. null: nothing of it is showing. */
  point: inPage(
    '',
    `const el = asElement(this)
    for (const r of el.getClientRects()) {
      const [l, t] = [Math.max(r.left, 0), Math.max(r.top, 0)], [w, h] = [Math.min(r.right, innerWidth) - l, Math.min(r.bottom, innerHeight) - t]
      if (w >= 1 && h >= 1 && getComputedStyle(el).visibility !== 'hidden') return { x: l + w / 2, y: t + h / 2 }
    }
    return null`,
  ),
  /** Whether pressing \`hit\` is pressing this element. */
  related: inPage(
    'hit',
    `const [a, b] = [asElement(this), asElement(hit)]
    return a.contains(b) || b.contains(a) || controlOf(a) === controlOf(b) || a.control === b || b.control === a || controlOf(b).contains(a)`,
  ),
  /** What a press here does, as far as can be told from the document. */
  judge: inPage('', 'return judged(controlOf(asElement(this)))'),
  /** The focused element, through shadow roots. */
  active: `function() { let e = document.activeElement; while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement; return e ?? document.body }`,
  /** What Enter does while this element has focus: press it, or send its form. */
  enter: inPage('', 'return enterOf(controlOf(asElement(this)))'),
  /** Whether Enter, not a press, is what sends this element. */
  isField: inPage('', 'return isField(controlOf(asElement(this)))'),
  /** Readies a field for typing. */
  fill: inPage(
    'append',
    `const el = controlOf(asElement(this))
    if (isSecret(el)) return 'secret'
    const text = el.localName === 'textarea' || (el.localName === 'input' && !/^(submit|button|image|reset|checkbox|radio|file|hidden|color|range)$/.test(el.type))
    if ((!text && !el.isContentEditable) || el.disabled || el.readOnly) return 'not_editable'
    el.focus()
    if (/^(date|time|month|week|datetime-local)$/.test(el.type ?? '')) return 'value'
    if (text) { if (append) { try { el.setSelectionRange(el.value.length, el.value.length) } catch {} } else el.select() }
    else { const s = getSelection(); s.selectAllChildren(el); if (append) s.collapseToEnd() }
    return 'type'`,
  ),
  /** Date and time fields take a whole value, not keys. */
  setValue: inPage(
    'value',
    `const el = controlOf(asElement(this))
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value)
    if (value && el.value !== value) return false
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }))
    return true`,
  ),
  /** Picks options by what they say. Answers with the choices there are when one is not among them. */
  choose: inPage(
    'wanted',
    `const el = controlOf(asElement(this))
    if (el.localName !== 'select') return { ok: false, choices: null }
    const all = [...el.options], found = wanted.map((w) => all.find((o) => clean(o.label) === clean(w) || o.value === w))
    if (found.includes(undefined) || (found.length > 1 && !el.multiple)) return { ok: false, choices: all.slice(0, 60).map((o) => clean(o.label)) }
    for (const o of all) o.selected = found.includes(o)
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }))
    return { ok: true, choices: null }`,
  ),
  label: inPage('', 'const el = controlOf(asElement(this)); return { label: nameOf(el), secret: isSecret(el) }'),
  isFileInput: inPage('', `const el = asElement(this); return el.localName === 'input' && el.type === 'file'`),
  /** What a password field holds, so the same text can be taken out wherever else the page shows it. */
  secretValue: inPage('', `const el = asElement(this); return isSecret(el) ? el.value : ''`),
  /** Before the right button goes down: notes whether the page answers it with a menu of its own. */
  expectMenu: `function() {
    globalThis.ainaMenu?.off.abort()
    const seen = (globalThis.ainaMenu = { off: new AbortController(), event: null, own: null })
    const { signal } = seen.off
    addEventListener('contextmenu', (e) => { seen.event = e }, { capture: true, signal })
    addEventListener('contextmenu', (e) => { seen.own = e.defaultPrevented; e.preventDefault() }, { signal })
  }`,
  /** What a menu for this element offers. null: the page has its own. */
  spot: inPage(
    'word',
    `const el = asElement(this), seen = globalThis.ainaMenu
    seen?.off.abort(); globalThis.ainaMenu = undefined
    if (seen?.event && (seen.own ?? seen.event.defaultPrevented)) return null
    const web = (s) => typeof s === 'string' && /^(https?|mailto|tel):/i.test(s) ? s.slice(0, 8000) : null
    const control = controlOf(el), a = closest(el, 'a[href],area[href]')
    const spot = {
      link: web(a?.href), image: el.localName === 'img' ? web(el.currentSrc) : null, selection: selected(),
      editable: isField(control) && !control.disabled && !control.readOnly,
    }
    if (word && seen?.event && control === el && !spot.link && !spot.image && !spot.editable && !spot.selection) {
      const at = document.caretRangeFromPoint(seen.event.clientX, seen.event.clientY), s = getSelection()
      if (at?.startContainer.nodeType === 3 && el.contains(at.startContainer)) {
        s.removeAllRanges(); s.addRange(at); s.modify('move', 'backward', 'word'); s.modify('extend', 'forward', 'word')
        spot.selection = selected()
      }
    }
    return spot`,
  ),
  selected: inPage('', 'return selected()'),
  /** Turns a field's text into dots for one picture, and back. */
  dots: `function(on) { const s = this.style; if (!s) return; if (on) s.setProperty('-webkit-text-security', 'disc', 'important'); else s.removeProperty('-webkit-text-security') }`,
} as const

export type Judged = {
  readonly label: string
  readonly role: string
  readonly guard: GuardKind | null
  readonly fingerprint: string
}
