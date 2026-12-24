import { defineAction } from '../actions/define'
import { avatarPolicy } from '../core/avatar'
import type { PersonaId } from '../core/ids'
import { languages } from '../core/languages'
import { Picture } from '../core/picture'
import {
  AgentNameSchema,
  DisplayNameSchema,
  FileIdSchema,
  LoginIdSchema,
  NewPasswordSchema,
  PasskeyIdSchema,
  PasswordSchema,
  ProjectIdSchema,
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

const ProfileInput = z.object({
  displayName: DisplayNameSchema,
  timezone: TimeZoneSchema,
  language: z.enum(languages).nullable().optional(),
})

export const updateProfile = defineAction({
  name: 'account.update_profile',
  summary: text.actions.updateProfile,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  input: ProfileInput,
  example: { displayName: text.examples.person, timezone: 'Asia/Taipei' },
  run: (ctx, input) => ctx.services.profile.update(ctx.session, input),
})

export const setAvatar = defineAction({
  name: 'account.set_avatar',
  summary: text.avatars.actions.setOwn,
  mcp: null,
  humanOnly: true,
  scope: 'account',
  mutates: true,
  /** The picture the page cropped, as base64. null takes the avatar away. */
  input: z.object({
    image: z
      .base64()
      .max(Math.ceil(avatarPolicy.maxCroppedBytes / 3) * 4)
      .nullable(),
  }),
  example: { image: null },
  async run(ctx, input) {
    if (input.image === null) ctx.services.avatars.remove(ctx.session)
    else await ctx.services.avatars.setCropped(ctx.session, input.image)
    return ctx.services.me(ctx.session)
  },
})

/** How a bot that shares its connection with others gets a name and a face of its own (docs/decisions/44). */
export const introduce = defineAction({
  name: 'account.introduce',
  summary: text.personas.actions.introduce,
  mcp: { tool: 'introduce' },
  impact: 'adds',
  scope: 'account',
  mutates: true,
  namesCaller: true,
  availableTo: (actor) => actor.kind === 'agent',
  input: z.object({ name: AgentNameSchema }),
  example: { name: text.examples.bookkeeper },
  run: (ctx, input) => ctx.services.personas.introduce(ctx.session, input.name),
})

/** Parts of the picture's width and height, and how far in. Left out: the middle, the whole square. */
const focus = z.strictObject({
  x: z.number().min(0).max(1).optional(),
  y: z.number().min(0).max(1).optional(),
  zoom: z.number().min(1).max(avatarPolicy.maxZoom).optional(),
})

/** An agent's own picture, or with `as` a persona's. The one thing about itself it decides (decision 42). */
export const setAgentAvatar = defineAction({
  name: 'account.set_agent_avatar',
  summary: text.avatars.actions.setAgent,
  mcp: { tool: 'set_avatar' },
  scope: 'account',
  mutates: true,
  availableTo: (actor) => actor.kind === 'agent',
  input: z.object({
    image: z.union([z.object({ projectId: ProjectIdSchema, fileId: FileIdSchema }), z.literal('upload'), z.null()]),
    focus: focus.optional(),
  }),
  example: { image: 'upload', focus: { x: 0.5, y: 0.3, zoom: 1.5 } },
  async run(ctx, input) {
    const { actor } = ctx.meta
    const persona = actor.kind === 'agent' && actor.persona ? (actor.persona.id as PersonaId) : null
    if (input.image === null) {
      ctx.services.avatars.remove(ctx.session, persona)
      return {}
    }
    if (input.image === 'upload') {
      const link = ctx.services.avatars.uploadLink(ctx.session, persona, input.focus)
      return { ...link, note: text.avatars.uploadNote }
    }
    const webp = await ctx.services.avatars.setFromFile(ctx.session, input.image, persona, input.focus)
    return { picture: new Picture('image/webp', webp) }
  },
})

/** Who this connection is and who is registered behind it: never another's. */
export const whoami = defineAction({
  name: 'account.whoami',
  summary: text.personas.actions.whoami,
  mcp: { tool: 'whoami' },
  scope: 'account',
  mutates: false,
  availableTo: (actor) => actor.kind === 'agent',
  input: z.object({ name: AgentNameSchema.optional(), connection: z.literal(true).optional() }),
  example: {},
  run: (ctx, input) => ctx.services.personas.whoami(ctx.session, input),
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
  example: { newPassword: text.examples.password },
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
  example: { passkeyId: 'pk_01J00000000000000000000000', name: text.examples.phone },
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
