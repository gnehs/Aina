import { z } from 'zod'
import { text } from '../../core/text'
import { type CellJson, compact, type Json, type JsonObject, settingsKeys } from './wire'

/** Any JSON value, bounded so one cell or one rule cannot carry megabytes. */
export const JsonSchema: z.ZodType<Json> = z.lazy(() =>
  z.union([
    z.null(),
    z.boolean(),
    z.number(),
    z.string().max(100_000),
    z.array(JsonSchema).max(5_000),
    z.record(z.string().max(200), JsonSchema),
  ]),
)
export const JsonObjectSchema = z.record(z.string().max(200), JsonSchema) as z.ZodType<JsonObject>

const maxCellBytes = 256 * 1024

/** Univer's ICellData as Aina accepts it: known fields only, the style already resolved to an object. */
export const CellSchema = z
  .strictObject({
    v: z.union([z.string().max(50_000), z.number(), z.boolean()]).optional(),
    t: z.number().int().min(1).max(4).optional(),
    f: z.string().max(8_192).optional(),
    si: z.string().max(64).optional(),
    ft: z.number().int().optional(),
    fd: z.number().int().optional(),
    ref: z.string().max(64).optional(),
    xf: z.string().max(64).optional(),
    s: JsonObjectSchema.optional(),
    p: JsonObjectSchema.optional(),
    custom: JsonObjectSchema.optional(),
  })
  .refine((c) => JSON.stringify(c).length <= maxCellBytes, { message: text.sheet.cellTooLarge }) as z.ZodType<CellJson>

const dimKeys = { h: z.number(), ia: z.number(), ah: z.number(), hd: z.number(), w: z.number() }
export const DimSchema = z.strictObject({
  ...Object.fromEntries(Object.entries(dimKeys).map(([k, v]) => [k, v.optional()])),
  s: JsonObjectSchema.optional(),
  custom: JsonObjectSchema.optional(),
}) as z.ZodType<JsonObject>

export const SettingsSchema = z.strictObject(
  Object.fromEntries(settingsKeys.map((k) => [k, JsonSchema.optional()])),
) as z.ZodType<JsonObject>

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
