/** Formulas as a file must spell them: shared ones written out, newer functions marked, renamed tabs followed. */
import { text } from '../core/text'
import { columnIndex } from '../kinds/sheet/a1'
import { columnName } from '../kinds/sheet/wire'

/** Runs `change` over everything but the text in double quotes. */
const outsideStrings = (formula: string, change: (part: string) => string) =>
  formula
    .split(/("(?:[^"]|"")*"?)/)
    .map((part, i) => (i % 2 ? part : change(part)))
    .join('')

/** `A1`, `$A1`, whole columns and rows; not part of a longer name, a function or a tab's name. */
const reference =
  /(?<![\p{L}\p{N}_.$'])(?:(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})|(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})|(\$?)(\d{1,7}):(\$?)(\d{1,7}))(?![\p{L}\p{N}_(!'])/gu

/**
 * The formula of a cell filled from another, `rows` and `cols` away from the one that holds the text:
 * relative references move with it, `$` ones stay.
 */
export function shiftFormula(formula: string, rows: number, cols: number): string {
  if (rows === 0 && cols === 0) return formula
  const col = (fixed: string, name: string) => {
    if (fixed) return fixed + name
    const at = columnIndex(name) + cols
    return at < 0 ? '#REF!' : columnName(at)
  }
  const row = (fixed: string, n: string) => {
    if (fixed) return fixed + n
    const at = Number(n) + rows
    return at < 1 ? '#REF!' : String(at)
  }
  return outsideStrings(formula, (part) =>
    part.replace(reference, (_, c$, c, r$, r, a$, a, b$, b, x$, x, y$, y) => {
      if (c !== undefined) return col(c$, c) + row(r$, r)
      if (a !== undefined) return `${col(a$, a)}:${col(b$, b)}`
      return `${row(x$, x)}:${row(y$, y)}`
    }),
  )
}

/** Functions Excel added after 2007 are stored under a prefix; without it the file shows #NAME?. */
const newer = new Set(
  'ACOT ACOTH AGGREGATE ARABIC ARRAYTOTEXT BASE BETA.DIST BETA.INV BINOM.DIST BINOM.INV BITAND BITLSHIFT BITOR BITRSHIFT BITXOR BYCOL BYROW CEILING.MATH CEILING.PRECISE CHISQ.DIST CHISQ.INV CHISQ.TEST CHOOSECOLS CHOOSEROWS COMBINA CONCAT CONFIDENCE.NORM CONFIDENCE.T COT COTH COVARIANCE.P COVARIANCE.S CSC CSCH DAYS DECIMAL DROP ERF.PRECISE EXPAND EXPON.DIST F.DIST F.INV F.TEST FLOOR.MATH FLOOR.PRECISE FORECAST.LINEAR FORMULATEXT GAMMA GAMMA.DIST GAMMA.INV GAMMALN.PRECISE GAUSS HSTACK IFNA IFS IMCOSH IMCOT IMCSC IMCSCH IMSEC IMSECH IMSINH IMTAN ISFORMULA ISOMITTED ISOWEEKNUM LAMBDA LET LOGNORM.DIST LOGNORM.INV MAKEARRAY MAP MAXIFS MINIFS MODE.MULT MODE.SNGL MUNIT NEGBINOM.DIST NETWORKDAYS.INTL NORM.DIST NORM.INV NORM.S.DIST NORM.S.INV NUMBERVALUE PDURATION PERCENTILE.EXC PERCENTILE.INC PERCENTRANK.EXC PERCENTRANK.INC PERMUTATIONA PHI POISSON.DIST QUARTILE.EXC QUARTILE.INC RANDARRAY RANK.AVG RANK.EQ REDUCE RRI SCAN SEC SECH SEQUENCE SHEET SHEETS SKEW.P SORTBY STDEV.P STDEV.S SWITCH T.DIST T.INV T.TEST TAKE TEXTAFTER TEXTBEFORE TEXTJOIN TEXTSPLIT TOCOL TOROW UNICHAR UNICODE UNIQUE VALUETOTEXT VAR.P VAR.S VSTACK WEBSERVICE WEIBULL.DIST WORKDAY.INTL WRAPCOLS WRAPROWS XLOOKUP XMATCH XOR Z.TEST'.split(
    ' ',
  ),
)

export const fileFormula = (formula: string): string =>
  outsideStrings(formula, (part) =>
    part.replace(/(?<![\p{L}\p{N}_.])([A-Za-z][A-Za-z0-9.]*)\(/gu, (all, name: string) => {
      const upper = name.toUpperCase()
      if (upper === 'FILTER' || upper === 'SORT') return `_xlfn._xlws.${name}(`
      return newer.has(upper) ? `_xlfn.${name}(` : all
    }),
  )

const tabReference = /'(?:\[[^\]]*\])?((?:[^']|'')+)'!|(?:\[[^\]]*\])?([^\s'"!+\-*/^&=<>(),;:{}%#@[\]]+)!/g
const quoted = (name: string) => (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) ? name : `'${name.replaceAll("'", "''")}'`)

/** `names` maps a tab's name as formulas write it to the one it has in the file. */
export const renameTabs = (formula: string, names: ReadonlyMap<string, string>): string =>
  outsideStrings(formula, (part) =>
    part.replace(tabReference, (all, q: string | undefined, plain: string | undefined) => {
      const to = names.get(q?.replaceAll("''", "'") ?? plain ?? '')
      return to === undefined ? all : `${quoted(to)}!`
    }),
  )

/** Names Excel accepts: 31 characters, none of `[]:*?/\`, no apostrophe at either end, unique whatever the case. */
export function tabNames(names: readonly string[]): string[] {
  const taken = new Set<string>(['history'])
  const clip = (s: string, n: number) => {
    const cut = s.slice(0, n)
    return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut
  }
  return names.map((name) => {
    const bare = name.replace(/[[\]:*?/\\]|\p{Cc}/gu, '_').replace(/^'+|'+$/g, '')
    const base = clip(bare.toWellFormed(), 31).replace(/'+$/, '') || text.sheet.unnamedTab
    let free = base
    for (let n = 2; taken.has(free.toLowerCase()); n++) free = `${clip(base, 31 - ` (${n})`.length)} (${n})`
    taken.add(free.toLowerCase())
    return free
  })
}
