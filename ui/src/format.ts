import { type Language, pageLanguage } from './language'
import type { NumberFormat } from './types'

const money: Intl.NumberFormatOptions = { style: 'currency', currency: 'TWD' }
const compact: Intl.NumberFormatOptions = { notation: 'compact', maximumFractionDigits: 1 }
/** The currency stays New Taiwan dollars in every language. */
const formatsIn = (language: Language) => {
  const make = (options: Intl.NumberFormatOptions) =>
    new Intl.NumberFormat(language, { minimumFractionDigits: 0, maximumFractionDigits: 2, ...options })
  return {
    full: { number: make({}), money: make(money) },
    short: { number: make(compact), money: make({ ...money, ...compact }) },
  }
}
const made = new Map<Language, ReturnType<typeof formatsIn>>()
function formats() {
  const language = pageLanguage()
  const has = made.get(language) ?? formatsIn(language)
  made.set(language, has)
  return has
}

export function formatNumber(value: number, format: NumberFormat = 'number'): string {
  if (typeof format === 'function') return format(value)
  const { full } = formats()
  return format === 'percent' ? `${full.number.format(value)}%` : full[format].format(value)
}

/** For an axis: 1萬 in place of 10,000. */
export function axisNumber(value: number, format: NumberFormat): string {
  if (typeof format === 'function' || format === 'percent' || Math.abs(value) < 10_000)
    return formatNumber(value, format)
  return formats().short[format].format(value)
}
