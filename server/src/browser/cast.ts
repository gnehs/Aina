type Send = (method: string, params?: Record<string, unknown>) => Promise<unknown>
type Picture = { readonly width: number; readonly height: number; readonly quality: number }

/**
 * The stream of pictures of one page. Chromium loses a start now and then while the tab is still being
 * made and says nothing about it, and a page that stands still would never show, so a start is asked again
 * until a picture comes of it. Only one that arrives after the start was answered is its own: one from an
 * earlier start can still come in between, and taking it for the new one leaves the screen frozen.
 */
export function createCast(send: Send, firstMs = 400) {
  let turn = 0
  let waiting: ReturnType<typeof setTimeout> | null = null
  /** When the picture shown last was drawn, and how many older ones came since. */
  let drawnLast = Number.NEGATIVE_INFINITY
  let older = 0
  const settle = () => {
    if (waiting) clearTimeout(waiting)
    waiting = null
  }

  async function start(picture: Picture, againMs = firstMs): Promise<void> {
    const mine = ++turn
    settle()
    // Stopped even when it is about to go on: only a start sends the current picture, at the size it says.
    await send('Page.stopScreencast').catch(() => undefined)
    if (mine !== turn) return
    await send('Page.startScreencast', {
      format: 'jpeg',
      quality: picture.quality,
      everyNthFrame: 1,
      maxWidth: picture.width,
      maxHeight: picture.height,
      // Or Chromium drops what it draws while three are on their way, the last one too: a page that stops then
      // shows as it was before.
      sendLastFrame: true,
    }).catch(() => undefined)
    if (mine !== turn) return
    waiting = setTimeout(() => void start(picture, Math.min(againMs * 2, 5_000)), againMs)
  }

  return {
    start: (picture: Picture) => start(picture),
    /**
     * A picture arrived. Whether to show it: Chromium encodes the three on their way at the same time, and on a
     * busy machine an older one is ready after a newer one. Of a page that stopped, that one would stay.
     */
    seen(drawn: number): boolean {
      // No more than the two others can be late. After that it is the clock, which was set back.
      if (drawn < drawnLast && older < 2) {
        older++
        return false
      }
      drawnLast = drawn
      older = 0
      settle()
      return true
    },
    async stop() {
      turn++
      settle()
      await send('Page.stopScreencast').catch(() => undefined)
    },
    /** The page is gone: nothing more is asked of it. */
    drop() {
      turn++
      settle()
    },
  }
}
export type Cast = ReturnType<typeof createCast>
