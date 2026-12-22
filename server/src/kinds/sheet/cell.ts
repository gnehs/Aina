import { z } from 'zod'
import { text } from '../../core/text'
import { type CellJson, compact, type Json, type JsonObject, limits, type settingsKeys } from './wire'

const maxDepth = 24
const maxText = 100_000

/**
 * Any JSON value, bounded so one cell or one rule cannot carry megabytes or nest until something that
 * walks it runs out of stack. `__proto__` as a key would set a prototype wherever the value is copied.
 */
function bounded(v: unknown, depth = 0): v is Json {
  if (v === null || typeof v === 'boolean') return true
  if (typeof v === 'number') return Number.isFinite(v)
  if (typeof v === 'string') return v.length <= maxText
  if (typeof v !== 'object' || depth >= maxDepth) return false
  if (Array.isArray(v)) return v.every((x) => bounded(x, depth + 1))
  return Object.entries(v).every(([k, x]) => k.length <= 200 && k !== '__proto__' && bounded(x, depth + 1))
}
export const JsonSchema = z.custom<Json>((v) => bounded(v), { message: text.sheet.badCell })
export const JsonObjectSchema = z.custom<JsonObject>(
  (v) => typeof v === 'object' && v !== null && !Array.isArray(v) && bounded(v),
  { message: text.sheet.badCell },
)

const maxCellBytes = 256 * 1024

/** Rich text is a Univer document; without its text stream the browser cannot draw the cell. */
const RichTextSchema = JsonObjectSchema.refine(
  (p) => z.looseObject({ body: z.looseObject({ dataStream: z.string().max(50_000) }) }).safeParse(p).success,
  { message: text.sheet.badCell },
)

/** Univer's ICellData as Aina accepts it: known fields only, the style already resolved to an object. */
export const CellSchema = z
  .strictObject({
    v: z.union([z.string().max(50_000), z.number(), z.boolean()]).optional(),
    t: z.number().int().min(1).max(4).optional(),
    f: z.string().max(limits.formulaLength).optional(),
    si: z.string().max(64).optional(),
    ft: z.number().int().optional(),
    fd: z.number().int().optional(),
    ref: z.string().max(64).optional(),
    xf: z.string().max(64).optional(),
    s: JsonObjectSchema.optional(),
    p: RichTextSchema.optional(),
    custom: JsonObjectSchema.optional(),
  })
  .refine((c) => JSON.stringify(c).length <= maxCellBytes, { message: text.sheet.cellTooLarge }) as z.ZodType<CellJson>

const size = z.number().min(0).max(5_000)
const flag = z.union([z.literal(0), z.literal(1)])
export const DimSchema = z.strictObject({
  h: size.optional(),
  ia: flag.optional(),
  ah: size.optional(),
  hd: flag.optional(),
  w: size.optional(),
  s: JsonObjectSchema.optional(),
  custom: JsonObjectSchema.optional(),
}) as z.ZodType<JsonObject>

/** Split counts, and the first unfrozen line, which is -1 on an axis without frozen lines. */
const frozen = (max: number) => ({ split: z.number().int().min(0).max(max), start: z.number().int().min(-1).max(max) })
const [frozenRows, frozenCols] = [frozen(limits.rows), frozen(limits.columns)]
const settings = {
  type: z.number().int().optional(),
  tabColor: z.string().max(64).optional(),
  hidden: flag.optional(),
  freeze: z
    .strictObject({
      xSplit: frozenCols.split,
      ySplit: frozenRows.split,
      startRow: frozenRows.start,
      startColumn: frozenCols.start,
    })
    .partial()
    .optional(),
  defaultColumnWidth: size.optional(),
  defaultRowHeight: size.optional(),
  defaultStyle: z.union([z.string().max(64), JsonObjectSchema]).optional(),
  rowHeader: z.strictObject({ width: size.optional(), hidden: flag.optional() }).optional(),
  columnHeader: z.strictObject({ height: size.optional(), hidden: flag.optional() }).optional(),
  showGridlines: flag.optional(),
  gridlinesColor: z.string().max(64).optional(),
  rightToLeft: flag.optional(),
} satisfies Record<(typeof settingsKeys)[number], z.ZodType>
export const SettingsSchema = z.strictObject(settings) as z.ZodType<JsonObject>

const isFormula = (c: CellJson) => typeof c.f === 'string' || typeof c.si === 'string'

/**
 * Splits a cell into what is versioned and what is computed. A formula cell's value and type are the
 * formula engine's output, so they go to the derived calc table, never into the cell row.
 */
export function splitCell(cell: CellJson | null): { tracked: CellJson | null; calc: CellJson | null } {
  if (!cell) return { tracked: null, calc: null }
  if (!isFormula(cell)) return { tracked: cell, calc: null }
  const { v, t, ...rest } = cell
  const calc = compact({ v, t }) as CellJson | undefined
  return { tracked: rest, calc: calc ?? null }
}

/** Key-sorted JSON, so equal content is an equal string and the committer skips it. */
export const stableJson = (value: unknown): string => JSON.stringify(compact(value) ?? {})
