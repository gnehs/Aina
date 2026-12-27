/**
 * What runs inside a page, always in an isolated world: the page's own scripts can change the document
 * but not these functions. Kept as text because it never runs in this process.
 */
import { type GuardKind, longestSelection } from './protocol'

/**
 * Buttons that send something out, by what they say. Pictures without a name and odd wording get past
 * this, and every place that mentions it says so. Order matters: the first kind that matches names it.
 */
const guardWords: readonly (readonly [Exclude<GuardKind, 'submit'>, readonly string[]])[] = [
  [
    'pay',
    [
      '付款|付費|支付|結帳|結賬|結算|買單|下單|下訂|訂購|購買|搶購|立即買|確認訂|完成訂|預訂|預定|預約|訂房|訂位|訂票|購票|搶票|報名',
      '轉帳|轉賬|匯款|提款|提領|儲值|加值|繳費|繳款|捐款|捐贈|贊助|刷卡|扣款|訂閱|續訂|續費|出價|下注|立即下標',
      '付费|结账|结算|买单|下单|下订|订购|购买|抢购|秒杀|立即买|确认订|完成订|提交订|预订|预定|预约|订房|订座|订票|购票|抢票|报名',
      '转账|汇款|提现|充值|缴费|捐赠|赞助|打赏|订阅|续订|续费|出价',
      '支払|決済|購入|注文|レジに進|レジへ進|今すぐ買|買う|予約|申し?込|入札|送金|振込|振り込|入金|出金|チャージ|寄付|課金|購読',
      '\\b(pay|payment|purchase|buy|checkout|check out|order now|bid now|reserve|donate|transfer|withdraw|top up|add funds|renew|subscribe)\\b',
      '\\b(place (an? |your )?(order|bid|bet)|(confirm|complete) (your )?(order|booking|reservation)|book (now|it|this|your|an? )|start ([\\w-]+ ){0,3}trial)',
    ],
  ],
  [
    'delete',
    [
      '刪除|移除|註銷|清空|取消訂|退訂|删除|注销|取消订|退订|削除|消去|退会|解約|空にする',
      '\\b(delete|remove|destroy|deactivate|unsubscribe|erase|empty (the )?(trash|bin)|(cancel|close) (my |your )?(order|subscription|booking|reservation|membership|plan|account))\\b',
    ],
  ],
  [
    'publish',
    [
      '發布|發佈|發表|張貼|刊登|公開|貼文|發文|发布|发表|张贴|公开|发帖|发文|投稿(?!者)|出品する|(ツイート|ポスト)する',
      '\\b(publish|post|tweet)\\b',
    ],
  ],
  [
    'send',
    [
      '送出|傳送|寄出|寄送|發送|提交|回覆|留言|发送|回复|送信|送る|返信|提出|応募|コメント',
      '\\b(send|submit|reply|comment)\\b',
    ],
  ],
  [
    'agree',
    [
      '(?<!不)同意(?!し(ない|ません)|書|书)|(?<!不)接受|我已閱讀|我已阅读|授權(?!條款|碼|資訊|合約)|授权(?!条款|码|信息|合同)|(?<!不)允許|(?<!不)允许|承諾する|承認|許可(?!し(ない|ません)|證|証)',
      '\\b(agree|accept|consent|authori[sz]e|(?<!don.t )allow)\\b',
    ],
  ],
]
/**
 * What only shows what was done before, though it names it. Left out before the words are looked for, and no
 * more than this: the rest of the button still counts. In Chinese only what is no verb with its object, as
 * 刪除紀錄 can be.
 */
const looksBack = [
  '(付款|付費|支付|結帳|結算|購買|訂購|預訂|預約|訂房|訂票|購票|報名|轉帳|匯款|提款|儲值|加值|繳費|捐款|扣款|刷卡|訂閱)(紀錄|記錄|歷史|明細|說明|須知|狀態|進度|查詢)',
  '(付款|付费|支付|结账|结算|购买|订购|预订|预约|订房|订票|购票|报名|转账|汇款|提现|充值|缴费|扣款|刷卡|订阅)(记录|历史|明细|说明|须知|状态|进度|查询)',
  '(支払い?|決済|購入|注文|予約|申し?込み?|入札|送金|振込|入金|出金|チャージ|寄付|課金|購読|削除|退会|解約|投稿|送信|返信|応募|コメント|公開)の?(履歴|一覧|状況|明細|について|とは|を見る|を表示)',
  '\\b(payment|purchase|checkout|transfer|subscribe|post|comment)s? (history|records?|status|policy)\\b',
]
/** A form's button that only looks things up or turns the page. */
const harmless =
  '搜尋|搜索|查詢|篩選|下一步|上一步|下一頁|查找|查询|筛选|下一页|検索|絞り込|次へ|前へ|戻る|\\b(search|find|filter|look up|next|previous)\\b'

/** A field only the person fills in: passwords, card numbers. */
const secretAutofill = '(^|\\s)(current-password|new-password|cc-number|cc-csc|cc-exp)'

/** Of what a page calls an element. */
export const longestLabel = 120

const helpers = `
  const clean = (s) => String(s ?? '').replace(/\\s+/g, ' ').trim().slice(0, ${longestLabel})
  // Asked of the platform: a form answers with a field of that name when it is asked itself.
  const parentOf = Object.getOwnPropertyDescriptor(Node.prototype, 'parentElement').get
  const slotOf = Object.getOwnPropertyDescriptor(Element.prototype, 'assignedSlot').get
  const rootOf = (n) => Node.prototype.getRootNode.call(n)
  const up = (el) => slotOf.call(el) ?? parentOf.call(el) ?? (rootOf(el) instanceof ShadowRoot ? rootOf(el).host : null)
  const closest = (el, sel) => { for (let e = el; e; e = up(e)) if (Element.prototype.matches.call(e, sel)) return e; return null }
  const asElement = (n) => n instanceof Element ? n : n.assignedSlot ?? n.parentElement ?? (n.getRootNode() instanceof ShadowRoot ? n.getRootNode().host : document.body)
  const firm = 'button,a[href],input,select,textarea,summary,[role=button],[role=link],[role=menuitem],[role=checkbox],[role=switch],[role=option],[role=tab]'
  const controls = firm + ',label,[contenteditable],[onclick]'
  const controlOf = (el) => closest(el, controls) ?? el
  /** What it shows, also of what is shown in it from outside its shadow root, and in the shadow roots in it. */
  const wordsOf = (el) => {
    const inside = [...(el.querySelectorAll?.('*') ?? [])]
    const more = inside.flatMap((e) => [...(e.localName === 'slot' ? e.assignedNodes({ flatten: true }) : []), ...(e.shadowRoot?.children ?? [])]).filter((n) => !/^(style|script)$/.test(n.localName))
    return [el.innerText ?? el.textContent ?? '', ...more.map((n) => n.nodeType === 1 ? wordsOf(n) : n.textContent)].join(' ')
  }
  const nameOf = (el) => {
    const by = (el.getAttribute('aria-labelledby') ?? '').split(/\\s+/).filter(Boolean).map((id) => el.getRootNode().getElementById?.(id)?.innerText ?? '').join(' ')
    const button = el.localName === 'input' && /^(submit|button|reset|image)$/.test(el.type)
    return clean(el.getAttribute('aria-label')) || clean(by) || (button ? clean(el.value || el.alt || (el.type === 'submit' ? 'Submit' : '')) : '')
      || clean(el.labels?.[0]?.innerText) || clean(wordsOf(el)) || clean(el.querySelector?.('img[alt],svg title')?.getAttribute?.('alt') ?? el.querySelector?.('svg title')?.textContent)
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
  const words = ${JSON.stringify(guardWords)}.map(([kind, any]) => [kind, new RegExp(any.join('|'), 'i')])
  const looksBack = new RegExp(${JSON.stringify(looksBack.join('|'))}, 'gi')
  /** Agreeing to cookies is part of reading most sites, and commits the person to nothing. */
  const aboutCookies = (el) => { for (let e = el, i = 0; e && i < 6; e = up(e), i++) { const t = e.textContent ?? ''; if (t.length > 3000) return false; if (/cookie|クッキー/i.test(t)) return true } return false }
  const guardOf = (el) => {
    if (el.localName === 'a' && el.href && /^https?:/.test(el.href) && el.href.split('#')[0] !== location.href.split('#')[0] && !el.hasAttribute('onclick')) return null
    if (/^(textarea|select)$/.test(el.localName) || (el.localName === 'input' && !/^(submit|button|image|reset|checkbox|radio)$/.test(el.type))) return null
    const button = el.matches('button,input,[role=button]')
    if (!button && el.isContentEditable) return null
    // A button can be named by something else than what it shows, and all alone in a shadow root also by the host.
    const root = rootOf(el)
    const host = root instanceof ShadowRoot && root.querySelectorAll(firm).length === 1 ? root.host.getAttribute('aria-label') : ''
    const said = [nameOf(el), host, button ? wordsOf(el) : '', el.getAttribute('title'), el.getAttribute('value')].map(clean).join(' ').replace(looksBack, ' ')
    for (const [kind, re] of words) if (re.test(said) && !(kind === 'agree' && aboutCookies(el))) return kind
    const form = isSubmit(el) ? el.form : null
    if (!form || new RegExp(${JSON.stringify(harmless)}, 'i').test(said)) return null
    if (closest(form, '[role=search]') || form.querySelector('input[type=search]')) return null
    const method = (el.getAttribute('formmethod') ?? form.getAttribute('method') ?? '').toLowerCase()
    return method === 'post' || !form.hasAttribute('action') ? 'submit' : null
  }
  /** What a press here is judged as: what can be pressed there, or else the button that is in. */
  const pressed = (el) => {
    const near = controlOf(el)
    if (near.isContentEditable && !near.matches('button,input,[role=button]')) return near
    const around = near.matches('button,[role=button]') ? closest(el, 'button') : closest(el, 'button,[role=button]')
    return [near, around].find((c) => c && guardOf(c)) ?? near
  }
  /** Where a press on it sends its form. */
  const goesTo = (el) => [el.getAttribute('formaction'), el.getAttribute('formmethod'), el.form?.getAttribute('action'), el.form?.getAttribute('method')].join(' ')
  const everything = function* (root) { for (const el of root.querySelectorAll('*')) { yield el; if (el.shadowRoot) yield* everything(el.shadowRoot) } }
  const fingerprint = (el, onlySeen = false) => {
    const parts = [location.href.split('#')[0], nameOf(el), goesTo(el)]
    for (const f of everything(document)) {
      if (onlySeen && f.type === 'hidden') continue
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
  const judged = (el, guard = guardOf(el)) => ({ label: nameOf(el), role: el.getAttribute('role') ?? el.localName, guard, fingerprint: fingerprint(el) })
  /** What Enter presses while this has focus, and what guards that. */
  const enterOf = (el) => {
    if (!isField(el)) return [el, guardOf(el)]
    if (el.localName === 'input' && el.form) {
      const pictures = [...el.getRootNode().querySelectorAll('input[type=image]')].filter((p) => p.form === el.form)
      const inOrder = (a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1)
      const button = [...el.form.elements, ...pictures].filter(isSubmit).sort(inOrder)[0] ?? el.form.querySelector('button')
      if (button) return [button, guardOf(button)]
      return [el, (el.form.getAttribute('method') ?? '').toLowerCase() === 'post' ? 'submit' : null]
    }
    const sends = [...everything(document)].find((e) => e.matches('button,[role=button],input[type=submit]') && /^(send|publish|submit)$/.test(guardOf(e) ?? ''))
    return el.localName === 'input' || !sends ? [el, guardOf(el)] : [sends, guardOf(sends)]
  }
`

/**
 * Beside every page from its start, so that nothing of the page hears of a press before it does. It lets
 * everything pass until `armGuard` runs, and again after that press.
 */
export const guardListens = `(() => {
  const hear = (globalThis.ainaHear ??= (e) => globalThis.ainaPress?.(e))
  globalThis.ainaListen = (on) => {
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'keydown', 'keypress', 'keyup', 'click'])
      on.addEventListener(type, hear, { capture: true })
  }
  ainaListen(window)
})()`

/**
 * For one press: judges what each of its events really reaches, and keeps the page from hearing of one that
 * needs a yes it has not got. `id` is the press's own. A closed shadow root hears of the same event again, and
 * only there can be seen what in it was reached.
 */
export const armGuard = (id: number) => `${guardListens};(() => {${helpers}
  let current = null, over = false, first = null, approved = null, unknown = null
  /** What we were told is there. Anything else that can have a closed shadow root may have one we know nothing of. */
  const seen = new WeakSet()
  const canHide = (el) => /-|^(article|aside|blockquote|body|div|footer|h[1-6]|header|main|nav|p|section|span)$/.test(el.localName) && !el.shadowRoot
  const keep = (e) => { e.preventDefault(); e.stopImmediatePropagation() }
  /** Whether \`el\` is in a shadow root of \`host\`, or in one in that. */
  const holds = (host, el) => { for (let r = rootOf(el); r instanceof ShadowRoot; r = rootOf(r.host)) if (r.host === host) return true; return false }
  // Not its words, which many a button changes as it goes down.
  const does = (el) => [guardOf(el), goesTo(el)].join(' ')
  const approve = (el) => {
    approved = { el, seen: fingerprint(el, true), does: new Map([el, el.control].filter(Boolean).map((one) => [one, does(one)])) }
  }
  const hear = (e) => {
    if (!e.isTrusted || over) return
    const starts = e.type === 'pointerdown' || e.type === 'keydown'
    if (e !== current) {
      // One press and no more: the next is somebody else's.
      if (starts && press.begun) return void (over = true)
      press.begun ||= starts
      current = e
    }
    if (press.held) return keep(e)
    if (e.type.startsWith('key') && e.key !== 'Enter' && e.key !== ' ') return
    const el = asElement(e.composedPath()[0])
    if (!seen.has(el) && (e.type === 'click' ? el === unknown : canHide(el))) {
      // It came there after the last look.
      unknown = el
      keep(e)
      if (!starts && e.type !== 'keypress') return
      press.held = el
      press.judged = judged(el, null)
      return
    }
    // What was approved is in a closed shadow root here, which tells.
    if (approved && holds(el, approved.el)) return
    let what = pressed(el), guard = guardOf(what)
    if (e.type.startsWith('key')) [what, guard] = e.key === 'Enter' ? enterOf(controlOf(el)) : [controlOf(el), guardOf(controlOf(el))]
    if (starts) first = what
    else if (e.type === 'mousedown') first ??= what
    if (!guard) return
    if (approved && starts && fingerprint(what, true) === approved.seen) {
      // Pages draw a button anew as the mouse comes, and of words shown in a shadow root Chromium gives the host.
      // While the approved one is there, no other is it.
      if (!approved.el.isConnected || holds(approved.el, what)) approve(what)
      if (what === approved.el) return
    }
    if (approved && !starts && approved.does.get(what) === does(what)) return
    keep(e)
    // Going down or coming up over something else than it began on is no press of that. Nor is a click on what holds both.
    const same = first && (what === first || holds(what, first))
    if (!same && (e.type !== 'click' || (first && !what.matches(controls) && (!first.isConnected || what.contains(first))))) return
    press.held = what
    press.judged = judged(what, guard)
  }
  const press = (e) => {
    try {
      hear(e)
    } catch {
      // What cannot be judged goes nowhere: a page can put anything in place of what is asked of its elements.
      keep(e)
      press.held ??= document.documentElement
      press.judged ??= { label: '', role: '', guard: 'submit', fingerprint: '' }
    }
  }
  press.id = ${id}
  press.begun = false
  press.held = press.judged = null
  press.expect = (node, approvedFor) => {
    const el = asElement(node)
    seen.add(el)
    for (let root = rootOf(el); root instanceof ShadowRoot; root = rootOf(root.host)) {
      if (root.mode !== 'closed') continue
      globalThis.ainaListen(root)
      seen.add(root.host)
    }
    if (!approvedFor) return
    approve(approvedFor === 'click' ? pressed(el) : approvedFor === 'Enter' ? enterOf(controlOf(el))[0] : controlOf(el))
  }
  globalThis.ainaPress = press
})()`
/**
 * Ends the judging of that press. `sentAt`: it was sent, and nobody heard back. A page that was held up and
 * only comes to this now takes up the press next, so its guard stays, and ends by itself after that one.
 */
export const disarmGuard = (id: number, sentAt: number | null) =>
  `if (globalThis.ainaPress?.id === ${id} && (${sentAt === null} || ainaPress.begun || Date.now() - ${sentAt ?? 0} < 250)) globalThis.ainaPress = undefined`
/** What the guard kept the page from hearing of, and what a press on that would have done. */
export const heldNode = 'function() { return globalThis.ainaPress?.held ?? null }'
export const heldJudged = 'globalThis.ainaPress.judged'

const inPage = (args: string, body: string) => `function(${args}) {${helpers}${body}}`

/** What is covered in this frame for the picture that is being taken, and what is to be put back after it. */
const coverState = `const c = (globalThis.ainaCover ??= {
    highlight: null, word: '', ranges: new Map(), sheets: new Map(), was: [],
    style(el, name, value) {
      if (!el?.style) return false
      if (el.style.getPropertyValue(name) === value && el.style.getPropertyPriority(name) === 'important') return false
      this.was.push([el, name, el.style.getPropertyValue(name), el.style.getPropertyPriority(name)])
      el.style.setProperty(name, value, 'important')
      return true
    },
    /** Up to the nearest one that is painted as one, which a line of a drawing or of a list is not. */
    hide(el) {
      let e = el?.closest('select') ?? el
      for (; e?.ownerSVGElement; e = e.ownerSVGElement);
      while (e && (!e.style || getComputedStyle(e).display === 'contents')) e = e.parentElement ?? e.getRootNode().host
      const still = this.style(e, 'transition-property', 'none')
      const gone = this.style(e, 'opacity', '0')
      if (getComputedStyle(e).opacity !== '0') throw new Error('still shows')
      return still || gone
    },
  });`
/** Puts everything back as the page had it. */
export const uncover = `(() => {
  const c = globalThis.ainaCover
  globalThis.ainaCover = undefined
  if (!c) return
  if (c.word) CSS.highlights.delete(c.word)
  for (const [root, sheet] of c.sheets) root.adoptedStyleSheets = root.adoptedStyleSheets.filter((s) => s !== sheet)
  const back = ([el, name, value, priority]) => value ? el.style.setProperty(name, value, priority) : el.style.removeProperty(name)
  const still = (w) => w[1] === 'transition-property'
  // What moves when it changes is let go only once it is back in its place.
  const moved = c.was.filter((w) => !still(w))
  for (const w of moved) back(w)
  for (const [el] of moved) getComputedStyle(el).opacity
  for (const w of c.was) if (still(w)) back(w)
})()`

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
  /** How much room a frame's element gives the page in it, before the page around shows it larger or smaller. */
  room: `function() {
    const s = getComputedStyle(this), n = (...of) => of.reduce((sum, k) => sum + (parseFloat(s[k]) || 0), 0), inBorder = s.boxSizing === 'border-box'
    return {
      width: n('width') - (inBorder ? n('paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth') : 0),
      height: n('height') - (inBorder ? n('paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth') : 0),
    }
  }`,
  /** Whether pressing \`hit\` is pressing this element. */
  related: inPage(
    'hit, added',
    `const [a, b] = [asElement(this), asElement(hit)]
    const within = (outer, el) => { for (let e = el; e; e = up(e)) if (e === outer) return true; return false }
    if (within(a, b) || controlOf(a) === controlOf(b) || a.control === b || b.control === a) return true
    // What styles add to an element lies over what is in it, and a press there does not reach that.
    return !added && (within(b, a) || within(controlOf(b), a))`,
  ),
  /** What a press here does, as far as can be told from the document. */
  judge: inPage('', 'return judged(pressed(asElement(this)))'),
  /**
   * Tells the guard of the press that is coming (press-guard.ts) what is under it or has focus. Listening again
   * changes nothing where it already does, and a page that wrote its document anew has made it stop.
   */
  expect: `function(approvedFor) { ${guardListens}; globalThis.ainaPress.expect(this, approvedFor) }`,
  /** The focused element, through shadow roots. */
  active: `function() { let e = document.activeElement; while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement; return e ?? document.body }`,
  /** What Enter does while this element has focus: press it, or send its form. */
  enter: inPage('', 'return judged(...enterOf(controlOf(asElement(this))))'),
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
  /** Whether typing may go on in this element, which has focus now. */
  takes: inPage(
    '',
    `const el = asElement(this)
    if (isSecret(el) || el.disabled || el.readOnly) return false
    if (el.isContentEditable || el.localName === 'textarea') return true
    return el.localName === 'input' && !/^(submit|button|image|reset|checkbox|radio|file|hidden|color|range|date|time|month|week|datetime-local)$/.test(el.type)`,
  ),
  /** A field of one line, which a line break on its own would send. */
  oneLine: inPage('', `return asElement(this).localName === 'input'`),
  /** Text that is edited in the page itself, which nothing empties but typing over it. */
  editable: inPage('', 'return controlOf(asElement(this)).isContentEditable'),
  /** What is in the field that was typed in. null: focus went on to another field. */
  typed: inPage(
    '',
    `const el = controlOf(asElement(this)), now = rootOf(el).activeElement
    if (now && now !== el && !el.contains(now) && isField(now)) return null
    return /^(input|textarea)$/.test(el.localName) ? el.value : el.innerText`,
  ),
  /**
   * Puts a whole text in a field, and tells the page as if it had been typed. What it looks at first and what it
   * writes are one step no page can get in between of: the field is still in this frame, and the frame still of
   * \`origin\`. Not by keys, which go wherever the page has put the focus by then.
   */
  put: inPage(
    'text, origin',
    `const el = controlOf(asElement(this)), area = el.localName === 'textarea'
    if (!area && (el.localName !== 'input' || !/^(text|password|tel|email|url|search|number|date|time|month|week|datetime-local)$/.test(el.type))) return 'not_editable'
    el.focus({ preventScroll: true })
    if (el.disabled || el.readOnly || !el.isConnected || el.ownerDocument !== document || document.defaultView !== self) return 'not_editable'
    if (self.origin !== origin || origin === 'null') return 'other_site'
    if (el.maxLength > 0 && text.length > el.maxLength) return 'not_taken'
    const { get, set } = Object.getOwnPropertyDescriptor((area ? HTMLTextAreaElement : HTMLInputElement).prototype, 'value')
    set.call(el, text)
    el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertReplacementText' }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    // Many a page puts spaces or dashes in, or writes it in capitals.
    const bare = (s) => s.replace(/[^\\p{L}\\p{N}]+/gu, '').toLowerCase()
    return text === get.call(el) || (bare(text) && bare(text) === bare(get.call(el))) ? 'ok' : 'not_taken'`,
  ),
  /** Takes out what is in a field. false: something is still there. What is no field is emptied by typing over it. */
  empty: inPage(
    '',
    `const el = controlOf(asElement(this))
    if (!/^(input|textarea)$/.test(el.localName)) return true
    const { get, set } = Object.getOwnPropertyDescriptor((el.localName === 'textarea' ? HTMLTextAreaElement : HTMLInputElement).prototype, 'value')
    if (el.disabled || el.readOnly) return true
    set.call(el, '')
    el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'deleteContentBackward' }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    return get.call(el) === ''`,
  ),
  /** The origin of the frame this is in, as the frame itself has it: a sandbox has none, whatever its address says. */
  origin: `function() { return this.ownerDocument?.defaultView === self && self.origin !== 'null' ? self.origin : null }`,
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
  /** `steps`: the arrow keys change what is in it. */
  label: inPage(
    '',
    'const el = controlOf(asElement(this)); return { label: nameOf(el), secret: isSecret(el), steps: /^(number|date|time|month|week|datetime-local)$/.test(el.type) }',
  ),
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
  /**
   * Covers what a text node says of \`pattern\` for one picture, or the element it is in where that cannot be done,
   * and says whether anything was not covered yet. Nothing of what the page consists of is touched: a highlight,
   * and for the rest a style that \`uncover\` takes back.
   */
  cover: `function(pattern, word) {
    ${coverState}
    const real = (n) => { let e = n; while (e && !(e instanceof Element)) e = e.parentNode ?? null; return e }
    const inOwn = this.nodeType === 3 && this.parentElement?.namespaceURI === 'http://www.w3.org/1999/xhtml'
    if (!inOwn) return c.hide(real(this) ?? this.getRootNode().host)
    const root = this.getRootNode()
    // A shadow is cast by the text below what covers it.
    const cast = getComputedStyle(this.parentElement).textShadow !== 'none' && c.style(this.parentElement, 'text-shadow', 'none')
    const found = [...this.data.matchAll(new RegExp(pattern, 'giu'))].map((m) => [m.index, m.index + m[0].length])
    // Only a part of it is here, and the rest in what stands beside it.
    if (!found.length) found.push([0, this.data.length])
    const has = c.ranges.get(this) ?? []
    if (found.every(([from, to]) => has.some((r) => r.startContainer === this && r.endContainer === this && r.startOffset <= from && r.endOffset >= to)) && root.adoptedStyleSheets?.includes(c.sheets.get(root))) return cast
    if (!root.adoptedStyleSheets) return c.hide(this.parentElement)
    if (!root.adoptedStyleSheets.includes(c.sheets.get(root))) {
      const sheet = new CSSStyleSheet()
      const black = 'color: transparent !important; background-color: #000 !important; -webkit-text-fill-color: transparent !important; -webkit-text-stroke-color: transparent !important; text-shadow: none !important;'
      sheet.replaceSync('::highlight(' + word + ') {' + black + '} ::selection {' + black + '}')
      c.sheets.set(root, sheet)
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet]
    }
    const made = found.map(([from, to]) => { const r = document.createRange(); r.setStart(this, from); r.setEnd(this, to); return r })
    c.ranges.set(this, made)
    c.highlight ??= new Highlight()
    c.highlight.priority = 2147483647
    for (const r of made) c.highlight.add(r)
    CSS.highlights.set((c.word = word), c.highlight)
    return true
  }`,
  /** The same for a whole element, whose text is not in the page itself: an image's, a list's, what a style adds. */
  hide: `function() { ${coverState} return c.hide(this) }`,
  /** Turns a field's text into dots for one picture. */
  dots: `function() { ${coverState} return c.style(this, '-webkit-text-security', 'disc') }`,
} as const

export type Judged = {
  readonly label: string
  readonly role: string
  readonly guard: GuardKind | null
  readonly fingerprint: string
}
