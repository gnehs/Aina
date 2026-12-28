/**
 * What an app draws or colours by itself where @aina/ui has something for it (docs/decisions/83): its own
 * form controls, tables and dialogs, and colours written straight into its style sheets. An app without a
 * look is told all of them along with why it does not build; one with a look is only told.
 */
import type { BuildIssue } from '../core/apps'
import { text } from '../core/text'
import { childrenOf, type Node, nameOf, noticesFor, type Place, placeOf, type Source, textOf, treeOf } from './syntax'

type Kind = keyof typeof text.apps.build.own
type Found = (kind: Kind, at: Place) => void

const elements = ['button', 'input', 'select', 'textarea', 'table', 'dialog'] as const
const mayDraw = new RegExp(`<\\s*(?:${elements.join('|')})\\b|createElement`)

/** An element's `type`, written as an attribute in JSX or as a property for createElement. */
function typeIn(node: Node): string | null {
  const props = (node.arguments as Node[] | undefined)?.[1]?.properties
  const written = (node.type === 'JSXOpeningElement' ? node.attributes : (props ?? [])) as Node[]
  const type = written.find((a) => nameOf(a.name ?? a.key) === 'type' || textOf(a.key) === 'type')
  const value = type?.value as Node | undefined
  return textOf(value?.type === 'JSXExpressionContainer' ? value.expression : value)
}

function kindOf(node: Node): Kind | null {
  let tag: string | null = null
  if (node.type === 'JSXOpeningElement') tag = nameOf(node.name)
  else if (node.type === 'CallExpression' || node.type === 'OptionalCallExpression') {
    const callee = node.callee as Node
    const method = callee.type === 'MemberExpression' ? nameOf(callee.property) : nameOf(callee)
    if (method === 'createElement') tag = textOf((node.arguments as Node[])[0])
  }
  const element = elements.find((e) => e === tag)
  if (element !== 'input') return element ?? null
  const type = typeIn(node)?.toLowerCase()
  if (type === 'hidden') return null
  return type === 'file' ? 'file' : 'input'
}

function inScript(source: Source, found: Found): void {
  if (!mayDraw.test(source.content)) return
  const rest = [treeOf(source)]
  for (let node = rest.pop(); node; node = rest.pop()) {
    const kind = kindOf(node)
    if (kind) found(kind, placeOf(source.path, node))
    rest.push(...childrenOf(node).reverse())
  }
}

const namedColors = `aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet
  brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan
  darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred
  darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue
  dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray
  green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen
  lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink
  lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen
  linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue
  mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy
  oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip
  peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown
  seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal
  thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen`
  .split(/\s+/)
  .join('|')
/** A colour by numbers. A function of a variable is that variable's colour, held as `@` below. */
const numbered = '#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\\w-])'
const functions = '(?<![\\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\\((?!\\s*(?:from\\s+)?@)'
const written = new RegExp(`${numbered}|${functions}`, 'i')
/** A colour by name is one only where a colour goes: elsewhere `tan` or `red` may name anything. */
const writtenOrNamed = new RegExp(`${numbered}|${functions}|(?<![\\w-])(?:${namedColors})(?![\\w(-])`, 'i')
const takesColor =
  /^(?:--.+|color|background.*|border.*|outline.*|column-rule.*|text-decoration.*|text-emphasis.*|.*-color|(?:box|text)-shadow|fill|stroke|filter|-webkit-text-(?:fill|stroke).*)$/i

const blank = (s: string) => s.replace(/[^\n]/g, ' ')

/** The style sheet with nothing left that cannot hold a colour, every place where it was. */
function onlyRules(css: string): string {
  const plain = css.replace(
    /\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|\burl\(\s*(?:"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|[^)"']*)\s*\)/gi,
    blank,
  )
  let out = ''
  let done = 0
  for (const { index } of plain.matchAll(/(?<![\w-])var\(/gi)) {
    if (index < done) continue
    let end = index + 4
    for (let open = 1; end < plain.length && open > 0; end++) {
      if (plain[end] === '(') open++
      else if (plain[end] === ')') open--
    }
    out += plain.slice(done, index) + plain.slice(index, end).replace(/[^\n]/g, '@')
    done = end
  }
  return out + plain.slice(done)
}

function inStyleSheet({ path, content }: Source, found: Found): void {
  const css = onlyRules(content)
  let from = 0
  let line = 1
  let lineFrom = 0
  let counted = 0
  // What ends in `{` is a selector or an at-rule, and `#add` there is not a colour.
  for (const end of [...css.matchAll(/[{};]/g), { 0: ';', index: css.length }]) {
    const piece = css.slice(from, end.index)
    const start = from
    from = end.index + 1
    const declared = end[0] !== '{' && piece.match(/^\s*([-\w]+)\s*:/)
    if (!declared) continue
    const [head, property = ''] = declared
    const color = piece.slice(head.length).match(takesColor.test(property) ? writtenOrNamed : written)
    if (color?.index === undefined) continue
    const at = start + head.length + color.index
    for (; counted < at; counted++) {
      if (css[counted] !== '\n') continue
      line++
      lineFrom = counted + 1
    }
    found('color', { path, line, column: at - lineFrom + 1 })
  }
}

const read = (source: Source, found: Found) => {
  if (/\.css$/i.test(source.path)) inStyleSheet(source, found)
  else if (/\.(?:[jt]sx?|mjs)$/i.test(source.path)) inScript(source, found)
}

export const ownParts = (sources: readonly Source[]): BuildIssue[] =>
  noticesFor(sources, read, (kind) => text.apps.build.own[kind])
