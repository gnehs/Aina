/** Whether whoever began a download may still have the rest of it. */
export type Continuing = { readonly still: () => boolean }

/** How long after access was taken back bytes may still go out. Asking costs a look at the project. */
const askEveryMs = 200

/**
 * What a long download gives out, for as long as whoever asked for it may have it: once `still` says no, the
 * rest is not read and the answer breaks off, so nobody takes a part for the whole.
 */
export function whileAllowed(body: ReadableStream<Uint8Array>, still: () => boolean): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  let asked = performance.now()
  return new ReadableStream<Uint8Array>({
    async pull(c) {
      const { value, done } = await reader.read()
      if (done) return c.close()
      if (performance.now() - asked >= askEveryMs) {
        if (!still()) {
          await reader.cancel().catch(() => undefined)
          return c.error(new Error('no longer allowed'))
        }
        asked = performance.now()
      }
      c.enqueue(value)
    },
    cancel: (why) => reader.cancel(why),
  })
}
