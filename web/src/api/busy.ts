/**
 * Someone with a view link is told to wait while the server has no time left for them (docs/decisions/34).
 * Nothing was done then, so what was asked is asked again when it says to, and the screens only see that it
 * took longer.
 */
type Listener = (why: string | null) => void
let listener: Listener = () => {}
let waiting = 0

/** Hears what the server said while anything waits, and null once nothing does. */
export const onBusy = (l: Listener) => {
  listener = l
}

const pause = (ms: number, signal: AbortSignal | null | undefined) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop)
      resolve()
    }, ms)
    signal?.addEventListener('abort', stop, { once: true })
  })

type Refusal = { error?: { code?: string; message?: string } }

export async function patiently(url: string, init: RequestInit): Promise<Response> {
  let waited = false
  try {
    for (;;) {
      init.signal?.throwIfAborted()
      const res = await fetch(url, init)
      if (res.status !== 429) return res
      const said = (await res
        .clone()
        .json()
        .catch(() => null)) as Refusal | null
      if (said?.error?.code !== 'busy') return res
      if (!waited) waiting++
      waited = true
      listener(said.error.message ?? '')
      await pause(Math.max(1, Number(res.headers.get('retry-after')) || 1) * 1000, init.signal)
    }
  } finally {
    if (waited && --waiting === 0) listener(null)
  }
}
