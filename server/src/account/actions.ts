import { defineAction } from '../actions/define'
import {
  DisplayNameSchema,
  LoginIdSchema,
  NewPasswordSchema,
  PasskeyIdSchema,
  PasswordSchema,
  TimeZoneSchema,
  z,
} from '../core/schema'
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

export const endLogin = defineAction({
  name: 'account.end_login',
  summary: text.actions.endLogin,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ loginId: LoginIdSchema }),
  example: { loginId: 'lgn_01J00000000000000000000000' },
  run: (ctx, input) => ({ logins: ctx.services.logins.end(ctx.session, input.loginId) }),
})

const ProfileInput = z.object({ displayName: DisplayNameSchema, timezone: TimeZoneSchema })

export const updateProfile = defineAction({
  name: 'account.update_profile',
  summary: text.actions.updateProfile,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: ProfileInput,
  example: { displayName: '小安', timezone: 'Asia/Taipei' },
  run: (ctx, input) => ctx.services.profile.update(ctx.session, input),
})

export const security = defineAction({
  name: 'account.security',
  summary: text.actions.security,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.security.read(ctx.session),
})

export const setPassword = defineAction({
  name: 'account.set_password',
  summary: text.actions.setPassword,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ currentPassword: PasswordSchema.optional(), newPassword: NewPasswordSchema }),
  example: { newPassword: '一段夠長的新密碼123' },
  run: (ctx, input) => ctx.services.security.setPassword(ctx.session, input),
})

export const removePassword = defineAction({
  name: 'account.remove_password',
  summary: text.actions.removePassword,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.security.removePassword(ctx.session),
})

export const passkeyOptions = defineAction({
  name: 'account.passkey_options',
  summary: text.actions.passkeyOptions,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.security.passkeyOptions(ctx.session),
})

export const addPasskey = defineAction({
  name: 'account.add_passkey',
  summary: text.actions.addPasskey,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  // The browser's credential.toJSON(); auth/passkeys.ts checks its shape before verifying it.
  input: z.object({ credential: z.looseObject({}) }),
  example: { credential: {} },
  run: (ctx, input) => ctx.services.security.addPasskey(ctx.session, input.credential),
})

export const renamePasskey = defineAction({
  name: 'account.rename_passkey',
  summary: text.actions.renamePasskey,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ passkeyId: PasskeyIdSchema, name: z.string().trim().min(1).max(60) }),
  example: { passkeyId: 'pk_01J00000000000000000000000', name: '手機' },
  run: (ctx, input) => ctx.services.security.renamePasskey(ctx.session, input.passkeyId, input.name),
})

export const removePasskey = defineAction({
  name: 'account.remove_passkey',
  summary: text.actions.removePasskey,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ passkeyId: PasskeyIdSchema }),
  example: { passkeyId: 'pk_01J00000000000000000000000' },
  run: (ctx, input) => ctx.services.security.removePasskey(ctx.session, input.passkeyId),
})

export const unlinkSso = defineAction({
  name: 'account.unlink_sso',
  summary: text.actions.unlinkSso,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.security.unlinkSso(ctx.session),
})

export const securityLog = defineAction({
  name: 'account.security_log',
  summary: text.actions.securityLog,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.securityLog.list(ctx.session),
})

export const dismissNotice = defineAction({
  name: 'account.dismiss_notice',
  summary: text.actions.dismissNotice,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.securityLog.dismissNotice(ctx.session),
})

/** What the web asks before it first lists projects: the sample projects, if this account has not had them. */
export const start = defineAction({
  name: 'account.start',
  summary: text.starters.start,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.starters.first(ctx.session),
})
