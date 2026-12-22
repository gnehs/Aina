/** A date typed without its year, 4/1 or 4月1日, said in full. Anything else comes back as it was. */
export function inYear(typed: string, year: string | number): string {
  const words = typed.normalize('NFKC').trim()
  const m = /^\d{1,2}(?:([-/.])\d{1,2}(?!\d|[-/.])|月\d{1,2}日)/.exec(words)
  return m ? `${year}${m[1] ?? '年'}${words}` : typed
}
