/** What a program can see of a page that is wrong on the screen, whoever drew it. Runs inside the app's frame. */
import type { Frame } from 'playwright'

export type Finding = {
  /** 疊在一起、超出畫面、被切掉、篩選換行. */
  readonly kind: 'overlap' | 'outside' | 'cut' | 'wrapped'
  readonly what: string
}

export const inspect = (frame: Frame): Promise<Finding[]> =>
  frame.evaluate(() => {
    type Box = { left: number; top: number; right: number; bottom: number }
    type Item = { el: Element; name: string; box: Box; field: boolean; layer: Element | null }
    const found: { kind: 'overlap' | 'outside' | 'cut' | 'wrapped'; what: string }[] = []
    const CONTROL =
      'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="radio"], [role="switch"], [role="checkbox"], [role="option"]'
    const wide = document.documentElement.clientWidth
    // What is open on top is what is looked at. What is behind it stands still and is covered on purpose.
    const dialogs = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open]')]
    const root = dialogs.filter((d) => d.checkVisibility({ visibilityProperty: true })).at(-1) ?? document.body

    const seen = (el: Element) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    /** From `el` on up. */
    const lineOf = (el: Element | null) => {
      const up: Element[] = []
      for (let p = el; p && p !== document.body; p = p.parentElement) up.push(p)
      return up
    }
    /** What of `r` its ancestors let through; `by` is the one that takes some of its width away. */
    const clip = (el: Element, r: DOMRect, own: boolean): { box: Box; by: Element | null } => {
      const box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
      let by: Element | null = null
      for (const p of lineOf(own ? el : el.parentElement)) {
        const cs = getComputedStyle(p)
        const at = p.getBoundingClientRect()
        // Text only a reader is told: one pixel, or clipped to nothing.
        if (cs.clipPath.startsWith('inset(50%')) return { box: { left: 0, top: 0, right: 0, bottom: 0 }, by: null }
        if (cs.overflowX !== 'visible') {
          if (box.left < at.left - 1 || box.right > at.right + 1) by ??= p
          box.left = Math.max(box.left, at.left)
          box.right = Math.min(box.right, at.right)
        }
        if (cs.overflowY !== 'visible') {
          box.top = Math.max(box.top, at.top)
          box.bottom = Math.min(box.bottom, at.bottom)
        }
      }
      return { box, by }
    }
    const layerOf = (el: Element) =>
      lineOf(el).find((p) => ['fixed', 'sticky'].includes(getComputedStyle(p).position)) ?? null
    const short = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 24)
    const nameOf = (el: Element) =>
      short(el.getAttribute('aria-label') || el.textContent || el.getAttribute('name') || el.tagName.toLowerCase())

    const items: Item[] = []
    const add = (el: Element, name: string, r: DOMRect, control: boolean) => {
      if (r.width < 2 || r.height < 2 || getComputedStyle(el).clipPath.startsWith('inset(50%')) return
      // Its own edge cuts the words in a box, never the box.
      const { box, by } = clip(el, r, !control)
      const scrolls = by && ['auto', 'scroll'].includes(getComputedStyle(by).overflowX)
      const dots = lineOf(el).some((p) => getComputedStyle(p).textOverflow === 'ellipsis')
      if (by && !scrolls && !dots) found.push({ kind: 'cut', what: `「${name}」` })
      if (!by && (r.right > wide + 1 || r.left < -1)) found.push({ kind: 'outside', what: `「${name}」` })
      if (box.right - box.left < 2 || box.bottom - box.top < 2) return
      items.push({ el, name, box, field: el.matches('input, select, textarea'), layer: layerOf(el) })
    }
    const words = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    while (words.nextNode()) {
      const node = words.currentNode
      const el = node.parentElement
      if (!el || !node.textContent?.trim() || !seen(el) || el.closest('option, script, style')) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      for (const r of range.getClientRects()) add(el, short(node.textContent), r, false)
    }
    for (const el of root.querySelectorAll(CONTROL)) if (seen(el)) add(el, nameOf(el), el.getBoundingClientRect(), true)

    const inside = (a: Box, b: Box) =>
      a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1
    for (const [i, a] of items.entries())
      for (const b of items.slice(i + 1)) {
        if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el) || a.layer !== b.layer) continue
        const w = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left)
        const h = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top)
        const low = Math.min(a.box.bottom - a.box.top, b.box.bottom - b.box.top)
        // Lines set tight share a few pixels of air.
        if (w <= 3 || h <= Math.max(3, low * 0.3)) continue
        // A field holds its own button and its unit.
        if ((a.field && inside(b.box, a.box)) || (b.field && inside(a.box, b.box))) continue
        found.push({ kind: 'overlap', what: `「${a.name}」和「${b.name}」` })
      }
    if (document.documentElement.scrollWidth > wide + 1)
      found.push({ kind: 'outside', what: `整頁比畫面寬 ${document.documentElement.scrollWidth - wide}px` })

    // A row to choose from: three or more short controls side by side, one of them marked.
    const rows = new Map<Element, Element[]>()
    for (const el of root.querySelectorAll('button, [role="tab"], [role="radio"], [role="option"], label:has(input)')) {
      if (!seen(el) || el.closest('form')) continue
      const parent = el.parentElement
      const group = parent && parent.children.length > 1 ? parent : parent?.parentElement
      if (group) rows.set(group, [...(rows.get(group) ?? []), el])
    }
    for (const [group, all] of rows) {
      const choices = all.filter((el) => nameOf(el).length <= 14 && el.getBoundingClientRect().height <= 60)
      const names = choices.map(nameOf)
      if (choices.length < 3) continue
      // A month is a grid of days.
      if (choices.length > 20 && names.filter((n) => /^\d+$/.test(n)).length > choices.length / 2) continue
      const look = (el: Element) =>
        ['class', 'style', 'data-variant', 'aria-pressed', 'aria-selected', 'aria-checked', 'aria-current']
          .map((a) => el.getAttribute(a))
          .join('|')
      const looks = new Set(choices.map(look))
      const checked = choices.some((el) => el.querySelector('input:checked'))
      if (looks.size < 2 && !checked) continue
      if (choices.length < 5 && group.closest('.aina-head, .aina-section-head')) continue
      const tops: number[] = []
      for (const el of choices) {
        const { top } = el.getBoundingClientRect()
        if (!tops.some((t) => Math.abs(t - top) < 8)) tops.push(top)
      }
      if (tops.length > 1 && tops.length < choices.length)
        found.push({ kind: 'wrapped', what: `${tops.length} 行：${names.slice(0, 12).join('、')}` })
    }
    const once = new Map(found.map((f) => [`${f.kind} ${f.what}`, f]))
    return [...once.values()].slice(0, 40)
  })
