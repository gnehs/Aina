/** The letters of covers, in the child (child.ts). Each font is in pieces, and only those a text uses are read. */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { covers, fontPieces, type Span } from '../../core/font-pieces'
import { readGiven } from '../../isolate/files'

type Piece = {
  readonly name: string
  readonly key: string
  readonly unicodeRange: Span[]
  readonly data: () => Uint8Array
}

/** Read now: later this process opens nothing but what it asks aina for. */
function family(name: string, style: string): Piece[] {
  return fontPieces(readFileSync(style, 'utf8')).map(({ file, spans }) => {
    const path = join(dirname(style), file)
    return { name, key: file, unicodeRange: spans, data: () => readGiven(path) }
  })
}

const has = (font: readonly Piece[], c: string) => font.some((p) => covers(p.unicodeRange, c.codePointAt(0) ?? 0))

export function fontsAt(paths: Readonly<Record<'tc' | 'sc' | 'jp' | 'emoji', string>>) {
  const tc = family('Noto Sans TC', paths.tc)
  const sc = family('Noto Sans SC', paths.sc)
  const jp = family('Noto Sans JP', paths.jp)
  const emoji = { name: 'Twemoji', key: 'emoji', data: () => readGiven(paths.emoji) }
  return {
    /**
     * All of them, with the one first whose shapes this text is meant to have. The same character is drawn in
     * another way in each language, and nothing says which one a name is in, so what it is written with does.
     */
    forText(text: string) {
      const rare = [...new Set(text)].filter((c) => /\p{Script=Han}/u.test(c) && !has(tc, c))
      const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)
      // Kanji that Japan alone writes that way, without a kana beside them.
      const japanese = kana || (rare.length > 0 && rare.every((c) => has(jp, c)))
      const order = japanese ? [jp, tc, sc] : rare.length ? [sc, tc, jp] : [tc, sc, jp]
      const fonts = [...order.flat(), emoji]
      return { fonts, fontFamilies: [...new Set(fonts.map((f) => f.name))] }
    },
  }
}
