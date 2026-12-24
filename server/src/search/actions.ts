import { defineAction } from '../actions/define'
import { z } from '../core/schema'
import { text } from '../core/text'

export const search = defineAction({
  name: 'search.query',
  summary: text.actions.search,
  mcp: { tool: 'search' },
  scope: 'account',
  mutates: false,
  input: z.object({ query: z.string().trim().min(1).max(200), limit: z.number().int().min(1).max(100).optional() }),
  example: { query: text.examples.search },
  run: (ctx, input) => ({ hits: ctx.services.search.query(ctx.session, input.query, input.limit ?? 20) }),
})
