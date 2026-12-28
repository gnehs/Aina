/** What an app is told it draws or colours by itself (apps/own-parts.ts). */
import { expect, test } from 'bun:test'
import { text } from '../core/text'
import { ownParts } from './own-parts'

const colorsIn = (css: string) => ownParts([{ path: 'a.css', content: css }])
const own = text.apps.build.own

test('each kind of element is said once, where it is first written, with the other places', () => {
  const source = `export const A = () => (
  <div>
    <button type="button">一</button>
    <Button>不算</Button>
    <motion.button />
    <input type="hidden" name="a" />
    <input type={'file'} />
    <input type="number" />
    <select />
    <textarea />
    <table />
    <dialog />
    {'<button> 只是字'}
  </div>
)
// <button> 在註解裡
document.createElement('button')
createElement('input', { type: 'file' })
createElement('input', { type: 'hidden' })
`
  const found = ownParts([{ path: 'apps/a/src/App.tsx', content: source }])
  expect(found.map((i) => i.message)).toEqual([
    `${own.button}${text.apps.build.alsoAt(1, ['apps/a/src/App.tsx:17'])}`,
    `${own.file}${text.apps.build.alsoAt(1, ['apps/a/src/App.tsx:18'])}`,
    own.input,
    own.select,
    own.textarea,
    own.table,
    own.dialog,
  ])
  expect(found[0]).toMatchObject({ file: 'apps/a/src/App.tsx', line: 3, column: 5 })
  expect(found[0]?.source).toBe('<button type="button">一</button>')
})

test('a colour written out in a style sheet is found, however it is written', () => {
  for (const value of [
    '#fff',
    '#0B5257',
    '#11223344',
    'rgb(0 0 0 / 0.5)',
    'rgba(0, 0, 0, 0.5)',
    'hsl(10 50% 50%)',
    'oklch(0.5 0.1 20)',
    'rgb(0 0 0 / var(--a))',
    'red',
    '1px solid rebeccapurple',
    'color-mix(in oklab, var(--aina-ink) 10%, white)',
  ]) {
    expect([value, colorsIn(`a { color: ${value}; }`).length]).toEqual([value, 1])
  }
  expect(colorsIn(':root { --brand: #123456 }')).toHaveLength(1)
  expect(colorsIn('a { box-shadow: 0 0 2px #000 }')).toHaveLength(1)
  const [found] = colorsIn('/* 一 */\n.a {\n  margin: 0;\n  background: #fff;\n}\n')
  expect(found).toMatchObject({ message: own.color, line: 4, column: 15, source: 'background: #fff;' })
})

test('what is not a colour written out is left alone', () => {
  const css = `
    #add, a[href="#fff"]:hover { color: var(--aina-ink); }
    @supports (color: #fff) { b { color: transparent } }
    .red .tan { color: currentColor; fill: inherit; white-space: nowrap; grid-area: tan; font-family: "Red" }
    .b { background: url(data:image/svg+xml,<svg fill="#fff"/>) , url("a#fff.png"); content: "#fff red" }
    /* color: #fff; */
    .c { color: var(--aina-red, var(--other)); border-color: var(--aina-line) }
    .d { color: rgb(from var(--aina-accent) r g b / 0.5); background: hsl(var(--h) 50% 50%) }
    .e { transition: color 0.2s; animation-name: gold-in; mask: url(#cafe) }
  `
  expect(colorsIn(css)).toEqual([])
})

test('a style sheet made to be expensive is read once', () => {
  const css = `a { color: #fff }\n${'url( '.repeat(200_000)}"${' '.repeat(100_000)}`
  const from = performance.now()
  expect(ownParts([{ path: 'a.css', content: css }])).toHaveLength(1)
  expect(performance.now() - from).toBeLessThan(2_000)
})
