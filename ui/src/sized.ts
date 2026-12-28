/** An address `fileUrl()` made for a file in the library (sdk/src/host.ts). */
const made = /_aina\/file\/[\w-]+\/\d+\/[\w-]+\/fil_\w+\/\d+(\?[^#]*)?$/

/**
 * That address asking for a smaller picture (docs/decisions/80). Any other address, and one that already
 * says a size or asks for the file itself, is left as it is.
 */
export function sized(src: string, size: 'small' | 'large'): string {
  const found = made.exec(src)
  const query = found?.[1] ?? ''
  if (!found || /[?&](size|download)\b/.test(query)) return src
  return `${src}${query ? '&' : '?'}size=${size}`
}
