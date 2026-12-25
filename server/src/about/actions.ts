import { defineAction } from '../actions/define'
import { z } from '../core/schema'
import { text } from '../core/text'

/** Which Aina this is. An admin is told of the server too. Only people: it is for a bug report. */
export const readAbout = defineAction({
  name: 'about.read',
  summary: text.actions.aboutRead,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.about.read(ctx.session),
})
