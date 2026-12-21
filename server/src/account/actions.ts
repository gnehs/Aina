import { defineAction } from '../actions/define'
import { z } from '../core/schema'
import { text } from '../core/text'

export const me = defineAction({
  name: 'account.me',
  summary: text.actions.me,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.me(ctx.session),
})

export const logout = defineAction({
  name: 'account.logout',
  summary: text.actions.logout,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({}),
  example: {},
  run: (ctx) => {
    ctx.services.logins.logout(ctx.session)
    return {}
  },
})

export const listLogins = defineAction({
  name: 'account.list_logins',
  summary: text.actions.listLogins,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ({ logins: ctx.services.logins.list(ctx.session) }),
})

export const logoutOthers = defineAction({
  name: 'account.logout_others',
  summary: text.actions.logoutOthers,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({}),
  example: {},
  run: (ctx) => ({ ended: ctx.services.logins.logoutOthers(ctx.session) }),
})
