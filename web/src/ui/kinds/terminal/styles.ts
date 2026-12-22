/**
 * xterm.js writes its colours into `<style>` elements beside its rows, which the page's CSP
 * (`style-src 'self'`) blocks. Those it makes while `run` goes on become constructed style sheets, which
 * the CSP allows. An inert `<template>` takes the element's place, and what is written to it goes to the
 * sheet. (An empty `<style>` would be blocked as well.)
 */
export function withOwnStyles(run: () => void): () => void {
  const sheets: CSSStyleSheet[] = []
  const make = document.createElement.bind(document)
  function createElement(tag: string, options?: ElementCreationOptions) {
    if (tag !== 'style') return make(tag, options)
    const sheet = new CSSStyleSheet()
    sheets.push(sheet)
    return Object.defineProperty(make('template'), 'textContent', {
      set: (css: string) => sheet.replaceSync(css),
      get: () => '',
    })
  }
  Object.defineProperty(document, 'createElement', { configurable: true, value: createElement })
  try {
    run()
  } finally {
    // The document's own method is on its prototype.
    Reflect.deleteProperty(document, 'createElement')
  }
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, ...sheets]
  return () => {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => !sheets.includes(s))
  }
}
