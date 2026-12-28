/** patches/parse5: a long doc is read in the time its length takes, not the square of it. */
import { expect, test } from 'bun:test'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { JSDOM }: { JSDOM: new () => { window: { document: { createElement(tag: string): Div } } } } = require('jsdom')
type Div = { innerHTML: string; readonly childNodes: { readonly length: number } }
/** What jsdom keeps its nodes in. */
const Tree: { prototype: { _node(of: unknown): unknown } } = createRequire(require.resolve('jsdom'))('symbol-tree')

/** How often jsdom looks at a node while it reads that many paragraphs. */
function looksFor(paragraphs: number): number {
  const div = new JSDOM().window.document.createElement('div')
  const { _node } = Tree.prototype
  let looks = 0
  Tree.prototype._node = function (of) {
    looks++
    return _node.call(this, of)
  }
  try {
    div.innerHTML = '<p>京都</p>'.repeat(paragraphs)
  } finally {
    Tree.prototype._node = _node
  }
  expect(div.childNodes.length).toBe(paragraphs)
  return looks
}

test('ten times the paragraphs are ten times the work for jsdom', () => {
  expect(looksFor(2000)).toBeLessThan(11 * looksFor(200))
})
