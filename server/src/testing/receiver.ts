/** Another service on this machine: writes down what it was sent and answers as it is told to. */
export type Received = { method: string; path: string; headers: Record<string, string>; body: string }

export function createReceiver() {
  const received: Received[] = []
  const cutOff: string[] = []
  let answer: (r: Received) => Response | Promise<Response> = () => new Response('ok')
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      const { pathname, search } = new URL(req.url)
      const headers = Object.fromEntries(req.headers)
      const r = { method: req.method, path: pathname + search, headers, body: await req.text() }
      received.push(r)
      req.signal.addEventListener('abort', () => cutOff.push(r.path))
      return answer(r)
    },
  })
  const port = server.port ?? 0
  return {
    port,
    received,
    /** The paths of requests whose sender left before the answer. */
    cutOff,
    url: (path = '/', host = '127.0.0.1') => `http://${host}:${port}${path}`,
    answers(fn: typeof answer) {
      answer = fn
    },
    stop: () => server.stop(true),
  }
}
export type Receiver = ReturnType<typeof createReceiver>
