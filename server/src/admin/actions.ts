import { defineAction } from '../actions/define'
import { InviteIdSchema, LoginLinkIdSchema, UserIdSchema, UsernameSchema, z } from '../core/schema'
import { text } from '../core/text'

/**
 * Server administration (spec §11). Only for people who are admins: anyone else gets not_found, and
 * no agent ever sees these. None of them opens a project, so an admin still cannot read anyone's content.
 */
const exampleUser = 'usr_01J00000000000000000000000'
const exampleInvite = 'inv_01J00000000000000000000000'

export const listUsers = defineAction({
  name: 'admin.list_users',
  summary: text.actions.adminListUsers,
  mcp: null,
  humanOnly: true,
  adminOnly: true,
  scope: 'account',
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.admin.users(ctx.session),
})

export const createInvite = defineAction({
  name: 'admin.create_invite',
  summary: text.actions.adminCreateInvite,
  mcp: null,
  humanOnly: true,
  adminOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ username: UsernameSchema.nullable(), isAdmin: z.boolean() }),
  example: { username: null, isAdmin: false },
  run: (ctx, input) => ctx.services.admin.createInvite(ctx.session, input),
})

export const revokeInvite = defineAction({
  name: 'admin.revoke_invite',
  summary: text.actions.adminRevokeInvite,
  mcp: null,
  humanOnly: true,
  adminOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ inviteId: InviteIdSchema }),
  example: { inviteId: exampleInvite },
  run: (ctx, input) => ctx.services.admin.revokeInvite(ctx.session, input.inviteId),
})

export const createResetLink = defineAction({
  name: 'admin.create_reset_link',
  summary: text.actions.adminResetLink,
  mcp: null,
  humanOnly: true,
  adminOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ userId: UserIdSchema }),
  example: { userId: exampleUser },
  run: (ctx, input) => ctx.services.admin.resetLink(ctx.session, input.userId),
})

export const revokeResetLink = defineAction({
  name: 'admin.revoke_reset_link',
  summary: text.actions.adminRevokeResetLink,
  mcp: null,
  humanOnly: true,
  adminOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ linkId: LoginLinkIdSchema }),
  example: { linkId: 'lnk_01J00000000000000000000000' },
  run: (ctx, input) => ctx.services.admin.revokeResetLink(ctx.session, input.linkId),
})

export const setDisabled = defineAction({
  name: 'admin.set_disabled',
  summary: text.actions.adminSetDisabled,
  mcp: null,
  humanOnly: true,
  adminOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ userId: UserIdSchema, disabled: z.boolean() }),
  example: { userId: exampleUser, disabled: true },
  run: (ctx, input) => ctx.services.admin.setDisabled(ctx.session, input.userId, input.disabled),
})

export const setAdmin = defineAction({
  name: 'admin.set_admin',
  summary: text.actions.adminSetAdmin,
  mcp: null,
  humanOnly: true,
  adminOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ userId: UserIdSchema, isAdmin: z.boolean() }),
  example: { userId: exampleUser, isAdmin: true },
  run: (ctx, input) => ctx.services.admin.setAdmin(ctx.session, input.userId, input.isAdmin),
})

export const siteSettings = defineAction({
  name: 'admin.settings',
  summary: text.actions.adminSettings,
  mcp: null,
  humanOnly: true,
  adminOnly: true,
  scope: 'account',
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.admin.settings(ctx.session),
})

export const updateSiteSettings = defineAction({
  name: 'admin.update_settings',
  summary: text.actions.adminUpdateSettings,
  mcp: null,
  humanOnly: true,
  adminOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ passwordLogin: z.boolean() }),
  example: { passwordLogin: true },
  run: (ctx, input) => ctx.services.admin.updateSettings(ctx.session, input),
})

export const ssoStatus = defineAction({
  name: 'admin.sso',
  summary: text.actions.adminSso,
  mcp: null,
  humanOnly: true,
  adminOnly: true,
  scope: 'account',
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.admin.ssoStatus(ctx.session),
})

export const setSsoOnly = defineAction({
  name: 'admin.set_sso_only',
  summary: text.actions.adminSetSsoOnly,
  mcp: null,
  humanOnly: true,
  adminOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({ only: z.boolean() }),
  example: { only: false },
  run: (ctx, input) => ctx.services.admin.setSsoOnly(ctx.session, input.only),
})

export const issueScimToken = defineAction({
  name: 'admin.issue_scim_token',
  summary: text.actions.adminIssueScimToken,
  mcp: null,
  humanOnly: true,
  adminOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.admin.issueScimToken(ctx.session),
})

export const revokeScimToken = defineAction({
  name: 'admin.revoke_scim_token',
  summary: text.actions.adminRevokeScimToken,
  mcp: null,
  humanOnly: true,
  adminOnly: true,
  scope: 'account',
  mutates: true,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.admin.revokeScimToken(ctx.session),
})
