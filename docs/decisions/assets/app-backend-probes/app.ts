// 示範 APP：一個 Immich 相簿的後端。
import { z } from 'zod'

const Id = z.uuid()
export default {
  async fetch(request: Request, env: { immich: { fetch(path: string, init?: RequestInit): Promise<Response> } }) {
    const url = new URL(request.url)
    if (url.pathname === '/api/hello') return Response.json({ pid: process.pid })
    if (url.pathname === '/api/work') {
      // 等平台 200 毫秒，再用 5 毫秒 CPU：像是查一次外部服務再整理結果。
      await Bun.sleep(200)
      const end = performance.now() + 5
      while (performance.now() < end);
      return Response.json({ pid: process.pid })
    }
    if (url.pathname === '/api/leak') return Response.json({ env: process.env, argv: process.argv })
    if (url.pathname === '/api/spin') for (;;);
    if (url.pathname === '/api/hog') {
      const kept: Uint8Array[] = []
      for (;;) kept.push(new Uint8Array(16 * 1024 * 1024).fill(1))
    }
    if (url.pathname === '/api/where') {
      const { readFileSync, readlinkSync, readdirSync } = await import('node:fs')
      const tell = <T>(f: () => T) => {
        try {
          return f()
        } catch (e) {
          return String((e as { code?: string }).code ?? e)
        }
      }
      return Response.json({
        uid: process.getuid?.(),
        net: tell(() => readlinkSync('/proc/self/ns/net')),
        links: tell(() =>
          readFileSync('/proc/net/dev', 'utf8')
            .split('\n')
            .slice(2)
            .map((l) => l.split(':')[0]?.trim())
            .filter(Boolean),
        ),
        rights: tell(() => readFileSync('/proc/self/status', 'utf8').match(/^(CapEff|NoNewPrivs):.*$/gm)),
        others: tell(() => readdirSync(url.searchParams.get('dir') ?? '/none')),
        otherEnv: tell(() => readFileSync(`/proc/${url.searchParams.get('pid')}/environ`, 'utf8').length),
        outside: await fetch('https://1.1.1.1/', { signal: AbortSignal.timeout(2000) }).then(
          (r) => r.status,
          (e) => String(e.code ?? e),
        ),
      })
    }
    if (url.pathname === '/api/big') return env.immich.fetch('/big')
    if (url.pathname === '/api/albums') return env.immich.fetch('/api/albums')
    const photo = url.pathname.match(/^\/api\/photos\/([^/]+)$/)?.[1]
    if (photo && Id.safeParse(photo).success) {
      const r = await env.immich.fetch(`/api/assets/${photo}/thumbnail`)
      return new Response(r.body, {
        status: r.status,
        headers: { 'content-type': r.headers.get('content-type') ?? '' },
      })
    }
    return new Response('not found', { status: 404 })
  },
}
