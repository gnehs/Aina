/** `{n}` and the like in a sentence of words.ts, filled in. */
export const say = (sentence: string, values: Record<string, string | number>) =>
  sentence.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ''))
