import { translated } from '../core/speaking'

/**
 * A tool's input schema as it is listed. Every client reads the whole list into its model's context, so
 * what only repeats, or tells a model nothing it would act on, is left out here. Arguments are not
 * checked against this: invoke checks them (actions/invoke.ts wireSchema), so what is accepted and
 * refused is the same. Nothing here may be stricter than what invoke takes (testing/tool-list.test.ts).
 */
export type JsonSchema = { readonly [key: string]: unknown }

/**
 * Set by the caller about itself and never near a limit, so their type is all there is to say. `reason`
 * is not one of them: how long it may be is worth knowing before writing it.
 */
const bare: ReadonlySet<string> = new Set(['task_id', 'model', 'as'])

const object = (v: unknown): v is JsonSchema => typeof v === 'object' && v !== null && !Array.isArray(v)

/** An id's pattern down to what says which kind of id goes there: `^prj_[0-9A-Z]{26}$` is `^prj_`. */
const idPattern = /^\^([a-z]+_)\[0-9A-Z(?:a-z)?\]\{[\d,]+\}\$$/

/** Whether it says nothing about an object's keys but that they are strings of some length. */
const anyKeys = (v: unknown) =>
  object(v) && Object.keys(v).every((k) => k === 'type' || k === 'minLength' || k === 'maxLength')

const empty = (v: unknown) =>
  v === false || (Array.isArray(v) && v.length === 0) || (object(v) && Object.keys(v).length === 0)

function node(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(node)
  if (!object(schema)) return schema
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(schema)) {
    if (key === '$schema') continue
    // What z.int() says on its own: no number sent as JSON gets there.
    if (key === 'maximum' && value === Number.MAX_SAFE_INTEGER) continue
    if (key === 'minimum' && value === Number.MIN_SAFE_INTEGER) continue
    // Nobody sends an empty name expecting it to count.
    if (key === 'minLength' && value === 1) continue
    if (key === 'propertyNames' && anyKeys(value)) continue
    if (key === 'default' && empty(value)) continue
    if (key === 'pattern' && typeof value === 'string') out[key] = value.replace(idPattern, '^$1')
    else if (key === 'properties' && object(value)) out[key] = properties(value)
    // Values a caller sends, not schemas.
    else if (key === 'enum' || key === 'const' || key === 'default' || key === 'required') out[key] = value
    else if (key === 'description' && typeof value === 'string') out[key] = translated(value)
    else out[key] = node(value)
  }
  return out
}

/** The keys here are field names, so one called `default` or `pattern` is a field like any other. */
const properties = (fields: JsonSchema): JsonSchema =>
  Object.fromEntries(Object.entries(fields).map(([name, schema]) => [name, node(schema)]))

export function listedSchema(full: JsonSchema): { type: 'object' } {
  const listed = node(full) as { type: 'object'; properties?: Record<string, JsonSchema> }
  for (const name of bare) {
    const field = listed.properties?.[name]
    if (field) listed.properties = { ...listed.properties, [name]: { type: field.type } }
  }
  return listed
}
