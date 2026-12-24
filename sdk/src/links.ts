/**
 * A page with no origin and no `allow-popups` opens nothing, so a way out to another website is handed to the
 * page around it, which shows the person the address and opens it on their press (docs/decisions/26). Nothing
 * here keeps an app in: the page around reads what it is handed as a stranger's.
 */

/** The address, when it is a website other than the one this page is served from. */
function outward(address: string): string | null {
  if (!URL.canParse(address, document.baseURI)) return null
  const url = new URL(address, document.baseURI)
  return /^https?:$/.test(url.protocol) && url.origin !== location.origin ? url.href : null
}
/**
 * Without a page around it there is nobody to ask: an old browser that opened the app by itself, or the tab
 * an agent tries it out in. Nothing opens there.
 */
function hand(url: string) {
  if (window.parent === window) return console.warn('Aina 沒有打開連結：這裡沒有可以向人確認的外層頁面。')
  asked = document.activeElement
  window.parent.postMessage({ aina: 'open', url }, location.origin)
}
/** What had the focus when a link was handed over. Chromium forgets it once the question has the focus. */
let asked: Element | null = null
addEventListener('focus', () => {
  if (asked instanceof HTMLElement && document.activeElement === document.body) asked.focus({ preventScroll: true })
  asked = null
})
// Whoever presses in the app chooses the place themselves.
addEventListener('pointerdown', () => (asked = null), true)

/** Where the link that was pressed leads. Through shadow roots, and in an SVG too. */
function pressed(e: MouseEvent): string | null {
  for (const node of e.composedPath()) {
    // In text being written a press puts the cursor there. With a key or the middle button a browser follows it even so.
    if (node instanceof HTMLAnchorElement && node.isContentEditable && plain(e)) return null
    if (node instanceof HTMLAnchorElement || node instanceof HTMLAreaElement) return node.getAttribute('href')
    if (node instanceof SVGAElement) return node.getAttribute('href') ?? node.getAttribute('xlink:href')
  }
  return null
}

const plain = (e: MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey

function followed(e: MouseEvent) {
  if (e.type === 'auxclick' && e.button !== 1) return
  const address = pressed(e)
  const url = address === null ? null : outward(address)
  if (url === null) return
  // Held at once, and before anything of the app's runs: with ⌘, Shift or the middle button a browser
  // opens a tab by itself, sandbox or not. An app that stops the press from going further is still heard.
  e.preventDefault()
  let kept = false
  // An app that handles the press itself keeps it.
  e.preventDefault = () => {
    kept = true
  }
  setTimeout(() => {
    if (!kept) hand(url)
  })
}

addEventListener('click', followed, true)
addEventListener('auxclick', followed, true)
window.open = (address) => {
  const url = address === undefined ? null : outward(String(address))
  if (!navigator.userActivation?.isActive) {
    console.warn('Aina 沒有打開連結：window.open 只有在人剛按過畫面時才有用。用 <a href> 讓人自己按。')
  } else if (url === null) {
    console.warn('Aina 沒有打開連結：window.open 只能打開外部的 http 和 https 網址。')
  } else hand(url)
  return null
}
