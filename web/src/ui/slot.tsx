import type { ReactNode } from 'react'

/*
 * For an element inside a sentence, such as a link: the sentence is made with its words marked and comes apart
 * there, so that no code has to know how a language writes around them. No text has these two characters.
 */
const OPEN = '\uFDD0'
const CLOSE = '\uFDD1'

export const marked = (words: string) => `${OPEN}${words}${CLOSE}`

/** What is before the first marked words, those words, and the rest. Without any: all of it, null and nothing. */
export function atMark(said: string): readonly [string, string | null, string] {
  const bare = (s: string) => s.replaceAll(OPEN, '').replaceAll(CLOSE, '')
  const from = said.indexOf(OPEN)
  const to = said.indexOf(CLOSE, from)
  return from < 0 || to < 0
    ? [bare(said), null, '']
    : [bare(said.slice(0, from)), said.slice(from + 1, to), bare(said.slice(to))]
}

/** A sentence with `children` where it takes its words. One that does not use them stands without. */
export function Placed({ said, children }: { said: (words: string) => string; children: ReactNode }) {
  const [before, words, after] = atMark(said(marked('')))
  return (
    <>
      {before}
      {words === null ? null : children}
      {after}
    </>
  )
}
