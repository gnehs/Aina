/** Joins class names, skipping what is off. */
export const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ')
