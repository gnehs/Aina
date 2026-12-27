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

const mapCache = {
  mcp: null,
  humanOnly: true,
  adminOnly: true,
  scope: 'account',
  input: z.object({}),
  example: {},
} as const

export const mapCacheUsage = defineAction({
  ...mapCache,
  name: 'admin.map_cache',
  summary: text.actions.adminMapCache,
  mutates: false,
  run: (ctx) => ctx.services.maps.usage(ctx.session),
})

export const clearMapCache = defineAction({
  ...mapCache,
  name: 'admin.clear_map_cache',
  summary: text.actions.adminClearMapCache,
  mutates: true,
  run: (ctx) => ctx.services.maps.clear(ctx.session),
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

const forAdmins = { mcp: null, humanOnly: true, adminOnly: true, scope: 'account' } as const
const use = { browser: z.boolean(), terminal: z.boolean(), automation: z.boolean() }

export const listOpenAddresses = defineAction({
  ...forAdmins,
  name: 'admin.list_open_addresses',
  summary: text.addresses.actions.list,
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.addresses.list(ctx.session),
})

export const openAddress = defineAction({
  ...forAdmins,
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
  ...forAdmins,
  name: 'admin.set_address_use',
  summary: text.addresses.actions.setUse,
  mutates: true,
  input: z.object({ addressId: AddressIdSchema, ...use }),
  example: { addressId: exampleAddress, browser: true, terminal: true, automation: false },
  run: (ctx, { addressId, ...input }) => ctx.services.addresses.setUse(ctx.session, addressId, input),
})

export const closeAddress = defineAction({
  ...forAdmins,
  name: 'admin.close_address',
  summary: text.addresses.actions.close,
  mutates: true,
  input: z.object({ addressId: AddressIdSchema }),
  example: { addressId: exampleAddress },
  run: (ctx, input) => ctx.services.addresses.close(ctx.session, input.addressId),
})

/** By setting, written as in core/settings.ts. null: back to the environment's value or the default. */
const SettingChanges = z
  .record(z.string().max(60), z.string().max(5_000).nullable())
  .refine((c) => Object.keys(c).length <= 60)

export const serverSettings = defineAction({
  ...forAdmins,
  name: 'admin.server_settings',
  summary: text.settings.actions.list,
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.settings.list(ctx.session, ctx.from),
})

export const updateServerSettings = defineAction({
  ...forAdmins,
  name: 'admin.update_server_settings',
  summary: text.settings.actions.update,
  mutates: true,
  input: z.object({
    changes: SettingChanges,
    /** Settings that were tested (`admin.test_sso`), saved together with `changes`. */
    draft: z.string().max(100).nullable().default(null),
    /** Warnings of an earlier answer the person agrees to. */
    accept: z.array(z.string().max(60)).max(20).default([]),
  }),
  example: { changes: { 'files.max_mb': '1024' } },
  run: (ctx, input) => ctx.services.settings.update(ctx.session, ctx.from, input),
})

export const previewProxies = defineAction({
  ...forAdmins,
  name: 'admin.preview_proxies',
  summary: text.settings.actions.previewProxies,
  mutates: false,
  input: z.object({ value: z.string().max(5_000) }),
  example: { value: '1' },
  run: (ctx, input) => ctx.services.settings.previewProxies(ctx.session, ctx.from, input.value),
})

export const testSso = defineAction({
  ...forAdmins,
  name: 'admin.test_sso',
  summary: text.settings.actions.testSso,
  mutates: false,
  input: z.object({
    changes: SettingChanges,
    /** Settings tested before that `changes` go on top of: their secret cannot be read back. */
    draft: z.string().max(100).nullable().default(null),
  }),
  example: { changes: {} },
  run: (ctx, input) => ctx.services.settings.testSso(ctx.session, ctx.from, input),
})

export const ssoDraft = defineAction({
  ...forAdmins,
  name: 'admin.sso_draft',
  summary: text.settings.actions.ssoDraft,
  mutates: false,
  input: z.object({ draft: z.string().max(100) }),
  example: { draft: 'x' },
  run: (ctx, input) => ctx.services.settings.ssoDraft(ctx.session, input.draft),
})

export const settingChanges = defineAction({
  ...forAdmins,
  name: 'admin.setting_changes',
  summary: text.settings.actions.changes,
  mutates: false,
  input: z.object({}),
  example: {},
  run: (ctx) => ctx.services.settings.changes(ctx.session),
})
