import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { type ActionDef, mutates, type RequestFrom } from '../actions/define'
import { type Invoke, wireSchema } from '../actions/invoke'
import type { Session } from '../core/actor'
import { notFound, type Outcome } from '../core/errors'
import { Picture } from '../core/picture'
import { z } from '../core/schema'
import { translated } from '../core/speaking'
import { text } from '../core/text'
import type { Registry } from '../registry'
import { groupsWith, type Selection, selectTools, toolGroups } from './mcp-groups'
import { listedSchema } from './mcp-schema'
import { renderOutcome } from './render'

/**
 * The MCP tool table, derived from the registry. Only actions this session may use are listed
 * (spec §12). Validation is not done by the SDK: arguments go to invoke as they came, but for
 * `readBooleans`, so MCP and HTTP report errors the same way.
 *
 * The address may ask for some groups of them only (mcp-groups.ts).
 */
export type McpDeps = {
  readonly registry: Registry
  readonly invoke: Invoke
  /** Whether this session may see an action at all (actions/invoke.ts visibleTo). */
  readonly visible: (def: ActionDef, session: Session) => boolean
}

/** An agent's write is refused without a `reason`, so its list says the field has to be there. */
function inputSchemaOf(def: ActionDef, session: Session) {
  const listed = listedSchema(z.toJSONSchema(wireSchema(def), { io: 'input' })) as {
    type: 'object'
    required?: string[]
  }
  if (session.actor.kind === 'human' || !mutates(def)) return listed
  return { ...listed, required: [...(listed.required ?? []), 'reason'] }
}

/** What a client may tell a person, or ask them about, before it calls the tool. */
function annotationsOf(def: ActionDef, tool: string) {
  const readOnlyHint = def.impact === undefined && !mutates(def)
  return {
    title: text.mcp.titles[tool],
    readOnlyHint,
    ...(readOnlyHint ? {} : { destructiveHint: def.impact !== 'adds' }),
  }
}

/**
 * A client keeps the list of tools it read, sometimes for days and across an update of Aina. A field
 * added since has no type in that list, so `true` arrives as the text "true". It is read as a boolean
 * only where the field refuses the text and takes the boolean: a title may still be "true".
 */
function readBooleans(def: ActionDef, args: Record<string, unknown>): Record<string, unknown> {
  const { shape } = wireSchema(def)
  return Object.fromEntries(
    Object.entries(args).map(([name, sent]) => {
      const field = Object.hasOwn(shape, name) ? shape[name] : undefined
      if (!field || (sent !== 'true' && sent !== 'false')) return [name, sent]
      const meant = sent === 'true'
      return [name, !z.safeParse(field, sent).success && z.safeParse(field, meant).success ? meant : sent]
    }),
  )
}

export function createMcpServer(
  deps: McpDeps,
  session: Session,
  selection: Selection | null = null,
  from: RequestFrom | null = null,
): Server {
  const server = new Server(
    { name: 'aina', version: '0.0.0' },
    {
      capabilities: { tools: {} },
      instructions: selection
        ? `${text.skills.instructions}\n\n${text.mcp.grouped(selection.groups)}`
        : text.skills.instructions,
    },
  )
  const visible = deps.registry.actions.filter((a) => a.mcp && deps.visible(a, session))
  const listed = (tool: string) => !selection || selection.tools.has(tool)

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: visible.flatMap((a) => {
      const tool = a.mcp?.tool ?? a.name
      if (!listed(tool)) return []
      return {
        name: tool,
        description: translated(a.summary),
        inputSchema: inputSchemaOf(a, session),
        annotations: annotationsOf(a, tool),
      }
    }),
  }))

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const tool = request.params.name
    const def = deps.registry.byTool(tool)
    // Decided from the name and what the session may see at all, before any argument is read, so
    // being told how to list a tool says nothing about a project.
    const outcome: Outcome<unknown> =
      !def || !visible.includes(def)
        ? { ok: false, error: notFound }
        : !listed(tool)
          ? { ok: false, error: { code: 'not_allowed', message: text.mcp.notListed(tool, groupsWith(tool)) } }
          : await deps.invoke(def, session, readBooleans(def, request.params.arguments ?? {}), from)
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

/**
 * The groups the address asks for, or the answer to one that names none there is. Read before who is
 * asking: a person should not be sent to approve a connection that is then refused.
 */
export function readGroups(request: Request): { selection: Selection | null } | { refused: Response } {
  const asked = selectTools(new URL(request.url).searchParams.getAll('tools'))
  if ('selection' in asked) return asked
  const message = text.mcp.noGroup(asked.unknown, Object.keys(toolGroups))
  const error = { code: -32602, message }
  return { refused: Response.json({ jsonrpc: '2.0', id: null, error }, { status: 400 }) }
}

/** Streamable HTTP, stateless: one server and transport per request, identity already resolved. */
export async function handleMcpRequest(
  deps: McpDeps,
  session: Session,
  request: Request,
  selection: Selection | null,
  from: RequestFrom,
): Promise<Response> {
  const server = createMcpServer(deps, session, selection, from)
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true })
  await server.connect(transport)
  try {
    return await transport.handleRequest(request)
  } finally {
    await server.close()
  }
}
