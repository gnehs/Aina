/**
 * Why aina hangs up on someone watching a live view: they may not watch it any more, or aina itself is
 * going away and they should come back.
 */
export type HangUp = 'not_allowed' | 'closing'
