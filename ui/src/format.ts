import type { NumberFormat } from './types'

const make = (options: Intl.NumberFormatOptions) =>
  new Intl.NumberFormat('zh-TW', { minimumFractionDigits: 0, maximumFractionDigits: 2, ...options })
const money: Intl.NumberFormatOptions = { style: 'currency', currency: 'TWD' }
const full = { number: make({}), money: make(money) }
const compact: Intl.NumberFormatOptions = { notation: 'compact', maximumFractionDigits: 1 }
const short = { number: make(compact), money: make({ ...money, ...compact }) }

export function formatNumber(value: number, format: NumberFormat = 'number'): string {
  if (typeof format === 'function') return format(value)
  return format === 'percent' ? `${full.number.format(value)}%` : full[format].format(value)
}

/** For an axis: 1萬 in place of 10,000. */
export function axisNumber(value: number, format: NumberFormat): string {
  if (typeof format === 'function' || format === 'percent' || Math.abs(value) < 10_000)
    return formatNumber(value, format)
  return short[format].format(value)
}
