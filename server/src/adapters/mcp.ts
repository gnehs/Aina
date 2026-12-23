import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { ActionDef } from '../actions/define'
import { type Invoke, wireSchema } from '../actions/invoke'
import type { Session } from '../core/actor'
import { notFound, type Outcome } from '../core/errors'
import { Picture } from '../core/picture'
import { z } from '../core/schema'
import { text } from '../core/text'
import type { Registry } from '../registry'
import { renderOutcome } from './render'

/**
 * The MCP tool table, derived from the registry. Only actions this session may use are listed
 * (spec §12). Validation is not done by the SDK: arguments go to invoke unchanged, so MCP and HTTP
 * report errors the same way.
 */
export type McpDeps = {
  readonly registry: Registry
  readonly invoke: Invoke
  /** Whether this session may see an action at all (actions/invoke.ts visibleTo). */
  readonly visible: (def: ActionDef, session: Session) => boolean
}

export function createMcpServer(deps: McpDeps, session: Session): Server {
  const server = new Server(
    { name: 'aina', version: '0.0.0' },
    { capabilities: { tools: {} }, instructions: text.skills.instructions },
  )
  const visible = deps.registry.actions.filter((a) => a.mcp && deps.visible(a, session))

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
    const { rest, picture } = withoutPicture(outcome)
    return {
      content: [
        { type: 'text' as const, text: renderOutcome(rest) },
        ...(picture ? [{ type: 'image' as const, data: picture.base64, mimeType: picture.mime }] : []),
      ],
      isError: !outcome.ok,
    }
  })
  return server
}

/** A picture goes as an image the model can see, not as text beside the rest. */
function withoutPicture(outcome: Outcome<unknown>): { rest: Outcome<unknown>; picture: Picture | null } {
  if (!outcome.ok || typeof outcome.value !== 'object' || outcome.value === null)
    return { rest: outcome, picture: null }
  const { picture, ...value } = outcome.value as { picture?: unknown }
  return picture instanceof Picture ? { rest: { ...outcome, value }, picture } : { rest: outcome, picture: null }
}

/** Streamable HTTP, stateless: one server and transport per request, identity already resolved. */
export async function handleMcpRequest(deps: McpDeps, session: Session, request: Request): Promise<Response> {
  const server = createMcpServer(deps, session)
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true })
  await server.connect(transport)
  try {
    return await transport.handleRequest(request)
  } finally {
    await server.close()
  }
}
