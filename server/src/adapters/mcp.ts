import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { availableTo, type Invoke, wireSchema } from '../actions/invoke'
import type { Session } from '../core/actor'
import { notFound } from '../core/errors'
import { z } from '../core/schema'
import type { Registry } from '../registry'
import { renderOutcome } from './render'

/**
 * The MCP tool table, derived from the registry. Only actions this session may use are listed
 * (spec §12). Validation is not done by the SDK: arguments go to invoke unchanged, so MCP and HTTP
 * report errors the same way.
 */
export function createMcpServer(deps: { registry: Registry; invoke: Invoke }, session: Session): Server {
  const server = new Server({ name: 'aina', version: '0.0.0' }, { capabilities: { tools: {} } })
  const visible = deps.registry.actions.filter((a) => a.mcp && availableTo(a, session))

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: visible.map((a) => ({
      name: a.mcp?.tool ?? a.name,
      description: a.summary,
      inputSchema: z.toJSONSchema(wireSchema(a), { io: 'input' }) as { type: 'object' },
    })),
  }))

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const def = deps.registry.byTool(request.params.name)
    const outcome =
      def && visible.includes(def)
        ? await deps.invoke(def, session, request.params.arguments ?? {})
        : { ok: false as const, error: notFound }
    return { content: [{ type: 'text', text: renderOutcome(outcome) }], isError: !outcome.ok }
  })
  return server
}

/** Streamable HTTP, stateless: one server and transport per request, identity already resolved. */
export async function handleMcpRequest(
  deps: { registry: Registry; invoke: Invoke },
  session: Session,
  request: Request,
): Promise<Response> {
  const server = createMcpServer(deps, session)
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true })
  await server.connect(transport)
  try {
    return await transport.handleRequest(request)
  } finally {
    await server.close()
  }
}
