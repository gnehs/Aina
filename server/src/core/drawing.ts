/** Pictures drawn from HTML and CSS without a browser: covers of apps and files of the library (docs/decisions/81, 82). */

export type DrawnType = 'png' | 'jpeg' | 'webp'

export const drawingLimits = {
  htmlBytes: 64 * 1024,
  /** Of all the pictures it is given together, once they are unpacked. Not of those written into the page itself. */
  pixels: 24_000_000,
} as const

/** Why a page was not drawn. */
export type DrawProblem =
  | { readonly why: 'missing' | 'outside' | 'picture' | 'icon' | 'letters' | 'unreadable'; readonly what: string }
  | { readonly why: 'pixels' | 'blank' | 'large' }
