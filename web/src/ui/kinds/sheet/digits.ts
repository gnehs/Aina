/**
 * Digits of one width in the grid, so numbers under each other line up. Univer writes in Arial, whose digits are as
 * wide as each other until two 1s meet: kerning pulls those together. A canvas has no CSS to turn that off, and Univer
 * leaves it on unless a cell's own style says otherwise, so it is turned off where Univer measures words and where it
 * draws them. Both must agree, or a number would not end at the edge of its cell.
 */
import { FontCache, Text } from '@univerjs/preset-sheets-core'

const measure = FontCache.getMeasureText
FontCache.getMeasureText = function (content, font, kerning = 'none') {
  return measure.call(this, content, font, kerning)
}

const draw = Text.drawWith
Text.drawWith = function (ctx, ...rest) {
  ctx.fontKerning = 'none'
  return draw.call(this, ctx, ...rest)
}

const drawPlain = Text.drawPlainWith
Text.drawPlainWith = function (ctx, ...rest) {
  ctx.fontKerning = 'none'
  return drawPlain.call(this, ctx, ...rest)
}
