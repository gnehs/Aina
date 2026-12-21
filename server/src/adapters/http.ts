import { Hono, type MiddlewareHandler } from 'hono'
import type { Invoke } from '../actions/invoke'
import type { Session } from '../core/actor'
import { notFound } from '../core/errors'
import { text } from '../core/text'
import type { Registry } from '../registry'
import { handleMcpRequest } from './mcp'
import { renderOutcome, statusOf } from './render'

export type StaticHandler = MiddlewareHandler

/** Turns a request into a Session, or null. Bearer tokens now; cookies and OIDC arrive with the auth work. */
export type Authenticate = (request: Request, surface: 'web' | 'mcp') => Session | null

/**
 * One generic route for every action, plus the MCP endpoint. This file knows wire formats only:
 * no business rules, no database.
 */
export function createHttpApp(deps: {
  registry: Registry
  invoke: Invoke
  authenticate: Authenticate
  /** The built web app, served after the API routes; the last handler is the SPA fallback. */
  staticFiles: readonly StaticHandler[]
}) {
  const app = new Hono()
  const unauthenticated = () =>
    new Response(
      JSON.stringify({ ok: false, error: { code: 'unauthenticated', message: text.errors.unauthenticated } }),
      {
        status: 401,
        headers: { 'content-type': 'application/json' },
      },
    )

  app.post('/api/actions/:name', async (c) => {
    const session = deps.authenticate(c.req.raw, 'web')
    if (!session) return unauthenticated()
    const def = deps.registry.byName(c.req.param('name'))
    let body: unknown = {}
    try {
      body = await c.req.json()
    } catch {
      body = null
    }
    const outcome = def ? await deps.invoke(def, session, body) : { ok: false as const, error: notFound }
    return new Response(renderOutcome(outcome), {
      status: statusOf(outcome),
      headers: { 'content-type': 'application/json; charset=utf-8' },
    })
  })

  app.all('/mcp', async (c) => {
    const session = deps.authenticate(c.req.raw, 'mcp')
    if (!session) return unauthenticated()
    return handleMcpRequest(deps, session, c.req.raw)
  })

  app.get('/healthz', (c) => c.text('ok'))
  for (const h of deps.staticFiles) app.get('/*', h)
  return app
}
