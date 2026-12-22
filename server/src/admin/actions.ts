import { defineAction } from '../actions/define'
import { AddressIdSchema, InviteIdSchema, LoginLinkIdSchema, UserIdSchema, UsernameSchema, z } from '../core/schema'
import { text } from '../core/text'

/**
 * Server administration (spec §11). Only for people who are admins: anyone else gets not_found, and
 * no agent ever sees these. None of them opens a project, so an admin still cannot read anyone's content.
 */
const exampleUser = 'usr_01J00000000000000000000000'
const exampleAddress = 'adr_01J00000000000000000000000'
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

const addresses = { mcp: null, humanOnly: true, adminOnly: true, scope: 'account' } as const
const use = { browser: z.boolean(), terminal: z.boolean(), automation: z.boolean() }

export const listOpenAddresses = defineAction({
  ...addresses,
  name: 'admin.list_open_addresses',
  summary: text.addresses.actions.list,
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.addresses.list(ctx.session),
})

export const openAddress = defineAction({
  ...addresses,
  name: 'admin.open_address',
  summary: text.addresses.actions.open,
  mutates: true,
  input: z.object({
    host: z.string().trim().min(1).max(255),
    ports: z.array(z.number().int().min(1).max(65535)).max(50),
    ...use,
  }),
  example: { host: '192.168.1.20', ports: [8123], browser: true, terminal: false, automation: false },
  run: (ctx, input) => ctx.services.addresses.open(ctx.session, input),
})

export const setAddressUse = defineAction({
  ...addresses,
  name: 'admin.set_address_use',
  summary: text.addresses.actions.setUse,
  mutates: true,
  input: z.object({ addressId: AddressIdSchema, ...use }),
  example: { addressId: exampleAddress, browser: true, terminal: true, automation: false },
  run: (ctx, { addressId, ...input }) => ctx.services.addresses.setUse(ctx.session, addressId, input),
})

export const closeAddress = defineAction({
  ...addresses,
  name: 'admin.close_address',
  summary: text.addresses.actions.close,
  mutates: true,
  input: z.object({ addressId: AddressIdSchema }),
  example: { addressId: exampleAddress },
  run: (ctx, input) => ctx.services.addresses.close(ctx.session, input.addressId),
})
