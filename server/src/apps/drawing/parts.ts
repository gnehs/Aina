/** What pictures are drawn with, and where that is: a renderer, and fonts in pieces (docs/decisions/81). */
import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'

const { resolve } = createRequire(import.meta.url)
const at = (name: string) => realpathSync(resolve(name))

export const drawingParts = {
  renderer: at('@takumi-rs/wasm/takumi_wasm_bg.wasm'),
  tc: at('@fontsource-variable/noto-sans-tc/index.css'),
  sc: at('@fontsource-variable/noto-sans-sc/index.css'),
  jp: at('@fontsource-variable/noto-sans-jp/index.css'),
  emoji: at('twemoji-colr-font/twemoji.woff2'),
}
const { tc, sc, jp, emoji } = drawingParts
/** All a picture is drawn from, apart from what is sent along: the program's own, and nobody's data. */
export const drawingFolders = [tc, sc, jp, emoji].map((path) => dirname(path))
