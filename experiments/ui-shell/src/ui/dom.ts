/** `true` becomes a bare attribute and `false` drops it, so state reads as `[data-x]` in CSS. */
export function dataAttrs(attrs: Record<`data-${string}`, string | boolean | undefined>): object {
  return Object.fromEntries(
    Object.entries(attrs)
      .filter(([, v]) => v !== false && v !== undefined)
      .map(([k, v]) => [k, v === true ? "" : v]),
  )
}
