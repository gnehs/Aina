/** What a US keyboard sends for each character it can type. Anything else is put in as text. */
export type Stroke = {
  readonly key: string
  readonly code: string
  readonly windowsVirtualKeyCode: number
  /** Shift's bit where it is held, as Chromium counts the modifiers. */
  readonly modifiers: 0 | 8
}

/** Keys with a sign of their own: what each types without Shift and with it. */
const signs: readonly (readonly [code: string, keyCode: number, plain: string, shifted: string])[] = [
  ['Space', 32, ' ', ''],
  ['Semicolon', 186, ';', ':'],
  ['Equal', 187, '=', '+'],
  ['Comma', 188, ',', '<'],
  ['Minus', 189, '-', '_'],
  ['Period', 190, '.', '>'],
  ['Slash', 191, '/', '?'],
  ['Backquote', 192, '`', '~'],
  ['BracketLeft', 219, '[', '{'],
  ['Backslash', 220, '\\', '|'],
  ['BracketRight', 221, ']', '}'],
  ['Quote', 222, "'", '"'],
  ...[...')!@#$%^&*('].map((shifted, n) => [`Digit${n}`, 48 + n, String(n), shifted] as const),
  ...[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map(
    (upper) => [`Key${upper}`, upper.charCodeAt(0), upper.toLowerCase(), upper] as const,
  ),
]

const strokes = new Map<string, Stroke>(
  signs.flatMap(([code, windowsVirtualKeyCode, plain, shifted]) =>
    [plain, shifted].flatMap((key, i) =>
      key ? [[key, { key, code, windowsVirtualKeyCode, modifiers: i ? 8 : 0 }] as const] : [],
    ),
  ),
)

export const strokeOf = (character: string): Stroke | undefined => strokes.get(character)

/** One after the other as a person would count them. A line break is always `\n`. */
export const characters = (text: string): string[] =>
  [...new Intl.Segmenter().segment(text.replace(/\r\n?/g, '\n'))].map((s) => s.segment)
