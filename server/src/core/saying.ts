import { text } from './text'

/**
 * A sentence of the history the way it is stored: which one it is, and what goes into it. Whoever reads the
 * history gets it in their own language (docs/decisions/59). Rows from before this are plain strings, which
 * stay in the language they were written in.
 */
type Groups = {
  readonly database: typeof text.database.describe
  readonly sheet: typeof text.sheet.describe
}
export type Saying = {
  /** `database.add`, `type.text`. */
  readonly say: string
  readonly with: readonly (string | number | Saying)[]
}
/** What a write puts in the history: a person's own words, or a sentence of Aina's. */
export type Line = string | Saying

type Args<F> = F extends (...args: infer A) => string
  ? { [K in keyof A]: A[K] extends string ? A[K] | Saying : A[K] }
  : []

export const say = <G extends keyof Groups, K extends keyof Groups[G] & string>(
  group: G,
  key: K,
  ...args: Args<Groups[G][K]> & readonly (string | number | Saying)[]
): Saying => ({ say: `${group}.${key}`, with: args })
export const typeName = (type: keyof typeof text.database.types): Saying => ({ say: `type.${type}`, with: [] })

/** The same with every sentence said, for a reader. */
export type Told<T> = T extends string | number | boolean | null | undefined
  ? T
  : T extends Saying
    ? string
    : T extends readonly (infer I)[]
      ? readonly Told<I>[]
      : { readonly [K in keyof T]: Told<T[K]> }

const isSaying = (v: object): v is Saying =>
  'say' in v && typeof v.say === 'string' && 'with' in v && Array.isArray(v.with)

function tell(line: Line | number): string | number {
  if (typeof line !== 'object') return line
  const [group, key = ''] = line.say.split('.')
  const words: Readonly<Record<string, unknown>> =
    group === 'type' ? text.database.types : group === 'sheet' ? text.sheet.describe : text.database.describe
  const how = Object.hasOwn(words, key) ? words[key] : undefined
  if (typeof how === 'string') return how
  // Written by a later version: what it was about is still worth more than nothing.
  if (typeof how !== 'function') return line.with.map(tell).join(' ')
  return String(how(...line.with.map(tell)))
}

/** `detail` in the language of now. */
export function told<T>(detail: T): Told<T> {
  const read = (v: unknown): unknown => {
    if (typeof v !== 'object' || v === null) return v
    if (Array.isArray(v)) return v.map(read)
    if (isSaying(v)) return tell(v)
    return Object.fromEntries(Object.entries(v).map(([k, of]) => [k, read(of)]))
  }
  return read(detail) as Told<T>
}
