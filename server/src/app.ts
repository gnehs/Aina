import { existsSync, mkdirSync, readFileSync, statfsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createAddresses } from './actions/addresses'
import { createAutomation } from './actions/automation'
import { type BrowserDeps, createBrowser } from './actions/browser'
import type { ActionDef } from './actions/define'
import { createDeletion, nothing } from './actions/deletion'
import { createExports } from './actions/exports'
import { createFiles, type FileLimits } from './actions/files'
import { createInvoke, createVisitorInvoke, visibleTo } from './actions/invoke'
import { createOutbound, type OutboundOptions } from './actions/outbound'
import { createSecrets } from './actions/secrets'
import type { CredentialOps } from './actions/services'
import { createServices, writeMetaFor } from './actions/services'
import { createStarters } from './actions/starters'
import { createTerminal, type TerminalDeps } from './actions/terminal'
import { clientAddress, parseTrustedProxies, type TrustedProxies } from './adapters/address'
import { createAppSite } from './adapters/apps'
import { uploadFinisher } from './adapters/files'
import { createGitRoutes } from './adapters/git'
import { createGuestBudget, type GuestBudget } from './adapters/guest-budget'
import { type Authenticate, createHttpApp, type StaticHandler } from './adapters/http'
import { createApps } from './apps/service'
import { createAppPages } from './auth/apps'
import { createConnections } from './auth/connect'
import { createDirectory } from './auth/directory'
import { resumeSession } from './auth/grantee'
import { issueInvite, issueResetLink } from './auth/invites'
import { createLimits, loginLimits } from './auth/limits'
import { firstRunSetupLink } from './auth/logins'
import { registrationOptions, relyingParty, verifyRegistration } from './auth/passkeys'
import { checkPassword, createArgon2Queue } from './auth/passwords'
import { agentSessionFromToken } from './auth/session'
import { createSso, type SsoConfig, ssoPolicy } from './auth/sso'
import { issueAgentToken, issueScimToken } from './auth/tokens'
import { visitorOf } from './auth/view-links'
import { createWebAuth } from './auth/web'
import { findChromium } from './browser/launch'
import { createLink } from './browser/link'
import type { Session } from './core/actor'
import { Abort, fail } from './core/errors'
import type { TokenId } from './core/ids'
import type { OpenedAddress } from './core/reach'
import { text } from './core/text'
import { isPast } from './core/time'
import { createGate } from './gate/gate'
import { createFilesShown, hasFolder, locateFile, placeUnder, refuseIfFull } from './kinds/files/library'
import { loadMigrations, migrate, migrationState, preMigrationCopier, srcRoot } from './migrations/migrate'
import { ownNames } from './programs/reach'
import { ownSocketPath } from './programs/serve'
import { registry, resolveTable, trackedTables, visitorReads } from './registry'
import { createSnapshots, recoverPoints } from './snapshots/engine'
import { createPointSchedule } from './snapshots/schedule'
import type { AddressUse } from './store/addresses'
import { type AinaDb, createAinaDb } from './store/aina-db'
import { dataPaths, folderMode, pathsOfExisting } from './store/paths'
import { createProjectStores } from './store/project-store'
import { createServerSecrets } from './store/server-secrets'
import { openDb } from './store/sqlite'
import { createVault, loadMasterKey } from './store/vault'
import { createLink as createTerminalLink } from './terminal/link'

const MB = 1024 * 1024
/** Defaults for a personal server: a long video fits, and one project cannot fill the disk by itself. */
const defaultFileLimits: FileLimits = {
  maxFileBytes: 2048 * MB,
  maxProjectBytes: 50 * 1024 * MB,
  reserveBytes: 512 * MB,
}

function megabytes(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const raw = env[name]?.trim()
  if (!raw) return fallback
  if (!/^[1-9]\d{0,8}$/.test(raw)) throw new Error(text.cli.badMegabytes(name, raw))
  return Number(raw) * MB
}

/** Packages come from npm. A script that checks apps without a network may stand in for it, on this machine only. */
function testNpm(at: string | undefined, production: boolean): string | undefined {
  if (at && production) throw new Error(text.cli.npmInProduction)
  if (at && !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(at)) throw new Error(text.cli.badNpm)
  return at || undefined
}

/** Everything read from the environment, in one place. main.ts and cli.ts share it. */
export function configFromEnv(env: Record<string, string | undefined> = process.env) {
  const origins = (env.AINA_ORIGIN ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean)
  const port = Number(env.PORT ?? 3000)
  const trustedProxies = parseTrustedProxies(env.AINA_TRUSTED_PROXIES)
  if (!trustedProxies) throw new Error(text.cli.badTrustedProxies(env.AINA_TRUSTED_PROXIES ?? ''))
  return {
    dataDir: env.AINA_DATA ?? join(import.meta.dir, '..', '..', 'data'),
    port,
    /** Allowed origins for cookie writes; the first is the public URL printed in links. */
    origins: origins.length ? origins : null,
    /** Proxies allowed to name the client in X-Forwarded-For; none unless declared. */
    trustedProxies,
    npm: testNpm(env.AINA_NPM_REGISTRY?.trim(), env.NODE_ENV === 'production'),
    fileLimits: {
      ...defaultFileLimits,
      maxFileBytes: megabytes(env, 'AINA_MAX_FILE_MB', defaultFileLimits.maxFileBytes),
      maxProjectBytes: megabytes(env, 'AINA_MAX_PROJECT_FILES_MB', defaultFileLimits.maxProjectBytes),
    },
  }
}

/**
 * SSO is set up here and nowhere else: the client secret stays out of aina.db and its copies, and no
 * answer or log can carry it (rationale.md). Apart from configFromEnv because a server command must
 * still print a login link when these are wrong. null when AINA_OIDC_ISSUER is not set.
 */
export function ssoFromEnv(env: Record<string, string | undefined> = process.env): SsoConfig | null {
  const value = (name: string) => env[name]?.trim() || null
  const issuer = value('AINA_OIDC_ISSUER')?.replace(/(\/\.well-known\/openid-configuration)?\/*$/, '')
  if (!issuer) return null
  if (!/^https?:\/\//.test(issuer) || !URL.canParse(issuer)) throw new Error(text.cli.badOidcIssuer(issuer))
  const clientId = value('AINA_OIDC_CLIENT_ID')
  if (!clientId) throw new Error(text.cli.missingOidcClientId)
  const secretFile = value('AINA_OIDC_CLIENT_SECRET_FILE')
  return {
    issuer,
    clientId,
    clientSecret: value('AINA_OIDC_CLIENT_SECRET') ?? (secretFile ? readFileSync(secretFile, 'utf8').trim() : null),
    name: value('AINA_OIDC_NAME') ?? 'SSO',
    group: value('AINA_OIDC_GROUP'),
    adminGroup: value('AINA_OIDC_ADMIN_GROUP'),
  }
}

export type Config = ReturnType<typeof configFromEnv>

/** Where people open Aina: the first AINA_ORIGIN, else localhost on the port actually bound. */
export function publicUrl(config: Config, port: number = config.port): string {
  return config.origins?.[0] ?? `http://localhost:${port}`
}

/** The pages a one-time link opens; adapters/http.ts serves them. */
export const linkUrl = {
  login: (base: string, token: string) => `${base}/auth/login/${token}`,
  reset: (base: string, token: string) => `${base}/auth/reset/${token}`,
  setup: (base: string, token: string) => `${base}/auth/setup/${token}`,
}

/**
 * Assembly: aina.db → project stores → gate. Everything that needs a connection gets it injected here.
 * Opening runs pending migrations (with the pre-migration copy) and moves any events or outbox rows a
 * crash left behind. `origins` are where people open Aina (AINA_ORIGIN, else localhost on `port`);
 * passkeys belong to the first of them a browser allows WebAuthn on.
 */
/** Request → client address, filled by main.ts before routing. Requests are dropped with the map entry. */
const clientIps = new WeakMap<Request, string>()
const tokenTouchEveryMs = 10 * 60_000

export type SiteOptions = {
  origins?: readonly string[] | null
  port?: number
  now?: () => Date
  trustedProxies?: TrustedProxies
  sso?: SsoConfig | null
  /** Another npm, for tests. */
  npm?: string | undefined
  /** Shorter waits for tests. */
  ssoTiming?: Parameters<typeof createSso>[2]['timing']
  fileLimits?: Partial<FileLimits>
  /** Where the master key comes from when it is not the data folder's own file (store/vault.ts). */
  masterKey?: Record<string, string | undefined>
  /** Settings of the browser part, or null (tests that do not need it) for none at all. */
  browser?: Record<string, string | undefined> | null
  /** Another way to the browser program. Tests give one that answers by itself. */
  browserLink?: BrowserDeps['connect']
  /** The same two for the terminal. */
  terminal?: Record<string, string | undefined> | null
  terminalLink?: TerminalDeps['connect']
  /** How automations and secrets reach other services. */
  outbound?: Partial<Omit<OutboundOptions, 'opened'>>
  /** Free space on the disk holding a folder. Tests give their own. */
  freeBytes?: (dir: string) => number
  /** How much of the server people without an account may take. Tests give less. */
  guestBudget?: GuestBudget
}

const diskFree = (dir: string): number => {
  const s = statfsSync(existsSync(dir) ? dir : dirname(dir))
  return s.bavail * s.bsize
}

/** git knows only a name and a password; the token is the password. */
const gitPassword = (header: string): string | undefined => {
  const basic = header.match(/^Basic\s+([A-Za-z0-9+/=]+)$/i)?.[1]
  return basic
    ? Buffer.from(basic, 'base64')
        .toString('utf8')
        .replace(/^[^:]*:/, '')
    : undefined
}

export function openAina(dataDir: string, site: SiteOptions = {}) {
  const now = site.now ?? (() => new Date())
  /** One for everybody without an account, whichever kind of link they came with. */
  const guestBudget = site.guestBudget ?? createGuestBudget()
  const everywhere = dataPaths(dataDir)
  mkdirSync(everywhere.root, { recursive: true, mode: folderMode })
  // Before anything is opened or migrated: with a wrong key the server does not start and touches nothing.
  const vault = createVault(loadMasterKey(everywhere.masterKey, site.masterKey ?? {}))
  const ainaFile = openDb(everywhere.ainaDb)
  // What is deleted from it, a project's rows above all, does not stay readable in the file.
  ainaFile.run('PRAGMA secure_delete = ON')
  const paths = pathsOfExisting(everywhere, (id) => aina.project(id) !== null)
  migrate(ainaFile, loadMigrations(srcRoot, 'aina'), preMigrationCopier(paths.preMigration, 'aina'))
  const aina = createAinaDb(ainaFile)
  const serverSecrets = createServerSecrets(ainaFile, vault)
  const lost = serverSecrets.unreadable()
  if (lost.length) console.warn(text.cli.secretsUnreadable(lost))
  const migrations = { project: loadMigrations(srcRoot, 'project'), log: loadMigrations(srcRoot, 'log') }
  const stores = createProjectStores({
    paths,
    aina,
    migrate: (db, kind, label) => {
      migrate(db, migrations[kind], preMigrationCopier(paths.preMigration, label))
    },
    onOpen: (store) => {
      const r = recoverPoints(store, now)
      if (r.converted || r.lost) console.warn(text.cli.legacyRestorePoints(store.id, r.converted, r.lost))
      apps.follow(store)
    },
  })
  const gate = createGate({ aina, stores, filesShown: createFilesShown(trackedTables) })
  const siteUrl = site.origins?.[0] ?? `http://localhost:${site.port ?? 3000}`
  const apps = createApps({
    aina,
    gate,
    paths,
    siteUrl,
    now,
    npm: site.npm,
    hasFolder,
    metaFor: (session, action, reason) => writeMetaFor(aina, session, action, reason === null ? {} : { reason }),
  })
  try {
    stores.drainEvents()
  } catch (e) {
    // One project's broken files are no reason to keep everyone out. Its events wait for the next time.
    console.error('events not moved into the history yet:', e)
  }
  const snapshots = createSnapshots({
    // A copied data.db is itself the scratch file; it needs no pre-migration copy of its own.
    upgrade: (db) => migrate(db, migrations.project, () => db.path),
    now,
    code: apps.inStep,
  })
  // The schedule is the platform acting on every project, not a session, so it reaches stores directly.
  const pointSchedule = createPointSchedule({
    snapshots,
    projects: () => aina.projectSummaries().map((p) => p.id),
    store: (id) => stores.get(id),
    now,
  })
  const rp = relyingParty(site.origins ?? [`http://localhost:${site.port ?? 3000}`])
  const limits = createLimits(loginLimits, () => now().getTime())
  const connections = createConnections(aina, { limits, now })
  const argon2 = createArgon2Queue()
  const sso = site.sso
    ? createSso(aina, site.sso, {
        limits,
        log: (message) => console.warn(message),
        ...(site.ssoTiming ? { timing: site.ssoTiming } : {}),
      })
    : null
  const credentials: CredentialOps = {
    hashPassword: argon2.hash,
    checkPassword: (userId, password) => checkPassword({ aina, limits, argon2 }, userId, password),
    passkeys: rp && {
      rpId: rp.id,
      options: (account) => registrationOptions(aina, rp, account, 'register', null),
      async register(userId, response, name) {
        const verified = await verifyRegistration(aina, rp, response, 'register')
        if (!verified || verified.challenge.userId !== userId) return false
        aina.insertPasskey({ ...verified.passkey, userId, name, at: now().toISOString() })
        return true
      },
    },
    sso: sso && {
      issuer: sso.config.issuer,
      name: sso.config.name,
      group: sso.config.group,
      adminGroup: sso.config.adminGroup,
      confirmedForMs: ssoPolicy.confirmedForMs,
    },
    issueScimToken: (issuer, by) => issueScimToken(aina, issuer, by),
    issueInvite: (by, opts) => issueInvite(aina, by, opts),
    issueResetLink: (by, userId) => issueResetLink(aina, userId, by),
    issueToken: (agentId, opts) =>
      issueAgentToken(aina, agentId, {
        ...(opts.name === null ? {} : { name: opts.name }),
        ...(opts.projects === 'all' ? {} : { projects: opts.projects }),
        ...(opts.expiresAt === null ? {} : { expiresAt: opts.expiresAt }),
      }),
  }
  const files = createFiles({
    aina,
    gate,
    paths,
    siteUrl,
    now,
    limits: { ...defaultFileLimits, ...site.fileLimits },
    freeBytes: site.freeBytes ?? diskFree,
    resume: (grantee) => resumeSession(aina, grantee, now()),
    locate: locateFile,
    prepareFolder(tx, app, folder) {
      placeUnder(tx, app, folder)
      if (!app.replace) refuseIfFull(tx)
    },
  })
  const exported = createExports({
    aina,
    gate,
    paths,
    siteUrl,
    now,
    reserveBytes: { ...defaultFileLimits, ...site.fileLimits }.reserveBytes,
    freeBytes: site.freeBytes ?? diskFree,
    resume: (grantee) => resumeSession(aina, grantee, now()),
  })
  const openTo = (who: keyof AddressUse) => () =>
    aina.addresses.all().flatMap(({ host, ports, ...use }) => (use[who] ? [{ host, ports }] : []))
  const addresses = createAddresses(aina, () => {
    browser.addressesChanged(openTo('browser')())
    void terminal.addressesChanged()
  })
  // `invoke` exists by the time a program beside aina has a file to hand in.
  const finishUpload: BrowserDeps['finishUpload'] = async (session, projectId, id, reason) => {
    const done = await uploadFinisher({ files: files.web, invoke, registry })(session, projectId, {
      id,
      meta: { reason, taskId: null, model: null },
    })
    if (!done) return fail.notFound()
    if (!done.ok) throw new Abort(done.error)
    return (done.value as { id: string }).id
  }
  const browser = createBrowser({
    aina,
    gate,
    files,
    apps,
    // Like `invoke`, there by the time a page can be open.
    tryOut: (...asked) => appSite.tryOut(...asked),
    resume: (grantee) => resumeSession(aina, grantee, now()),
    finishUpload,
    users: paths.users,
    connect:
      site.browserLink ??
      ((onEvent) =>
        browserLink(site.browser ?? null, { users: paths.users, siteUrl, opened: openTo('browser') }, onEvent)),
    log: (message) => console.warn(message),
  })
  const git = createGitRoutes(apps)
  const terminal = createTerminal({
    aina,
    stores,
    gate,
    files,
    repo: apps.code.main,
    git: async (grantee, projectId, request, path) => {
      const session = resumeSession(aina, grantee, now(), { kind: 'git' })
      return session && git(session, request, projectId, path)
    },
    resume: (grantee) => resumeSession(aina, grantee, now()),
    finishUpload,
    connect:
      site.terminalLink ??
      ((onEvent, onClose) =>
        terminalLink(site.terminal ?? null, { workspaces: paths.workspaces, siteUrl }, onEvent, onClose)),
    log: (message) => console.error(message),
  })
  const outbound = createOutbound({
    allowPrivate: [],
    ...site.outbound,
    own: [...(site.outbound?.own ?? []), ...ownNames(siteUrl)],
    opened: openTo('automation'),
  })
  const secrets = createSecrets({ aina, stores, gate, vault, outbound, now })
  const automation = createAutomation({
    ...{ aina, stores, gate, vault, secrets, outbound, siteUrl, now },
    log: (message, error) => console.error(message, error),
  })
  const deletion = createDeletion({
    aina,
    paths: everywhere,
    keepers: {
      // First: whatever still works on the project then finds it gone.
      stores: stores.forget,
      files: files.forget,
      apps: apps.forget,
      browser: browser.forget,
      terminal: terminal.forget,
      automation: automation.forget,
      secrets: secrets.forget,
      // Its rows went with it.
      aina: nothing,
      addresses: nothing,
      connect: nothing,
      // These work on what the stores hand them, only while they are asked to.
      gate: nothing,
      snapshots: nothing,
      exports: nothing,
      // Not about projects.
      tables: nothing,
      credentials: nothing,
      siteUrl: nothing,
      starters: nothing,
    },
    has: (program) => ({ browser, terminal })[program].exists,
    log: (message, error) => console.error(message, error),
  })
  const services = createServices({
    aina,
    stores,
    gate,
    snapshots,
    tables: resolveTable,
    credentials,
    siteUrl,
    files: files.project,
    exports: exported.project,
    apps: apps.project,
    browser,
    terminal,
    addresses,
    deletion,
    starters: () => starters,
    connect: connections.desk,
    automation,
    secrets,
  })
  const invoke = createInvoke({ aina, gate, services })
  const starters = createStarters({
    aina,
    deletion,
    call: async <T>(session: Session, action: string, input: unknown): Promise<T> => {
      const def = registry.byName(action)
      if (!def) throw new Error(`no action ${action}`)
      const done = await invoke(def, session, input)
      if (!done.ok) throw new Abort(done.error)
      return done.value as T
    },
    createProject: services.account.projects.create,
    apps: apps.project,
    has: { browser: browser.exists, terminal: terminal.exists },
    siteUrl,
    now,
    log: (message, error) => console.error(message, error),
  })
  const visitorInvoke = createVisitorInvoke({ gate, reads: visitorReads })
  const visible = (def: ActionDef, session: Session) => visibleTo(def, session, aina)

  /** Bearer tokens → agents. People come in through `webAuth` (cookies), which every login ceremony feeds. */
  const authenticate: Authenticate = (request, surface) => {
    const header = request.headers.get('authorization') ?? ''
    const token = surface === 'git' ? gitPassword(header) : header.match(/^Bearer\s+(\S+)$/i)?.[1]
    const session = token ? agentSessionFromToken(aina, token, { kind: surface }) : null
    if (session?.actor.kind === 'agent') noteTokenUse(session.actor.tokenId, request, surface)
    return session
  }

  /**
   * When and from where a token was last used, for its person's token list. Written at most every
   * ten minutes unless the source changes, so an agent's every call does not write aina.db.
   */
  const noteTokenUse = (tokenId: TokenId, request: Request, surface: 'web' | 'mcp' | 'git') => {
    const t = aina.token(tokenId)
    if (!t) return
    const client = request.headers.get('user-agent')?.split(' ')[0]?.slice(0, 60)
    const from = [{ mcp: 'MCP', web: 'API', git: 'git' }[surface], clientIps.get(request), client]
      .filter(Boolean)
      .join(' · ')
    const at = now()
    if (
      t.lastUsedFrom === from &&
      t.lastUsedAt &&
      !isPast(Date.parse(t.lastUsedAt) + tokenTouchEveryMs, at.getTime())
    ) {
      return
    }
    aina.touchToken(t.id, at.toISOString(), from)
  }
  const appPages = createAppPages(aina, now)
  const appSite = createAppSite({
    apps,
    pages: appPages,
    invoke,
    visitorInvoke,
    limits,
    guestBudget,
    registry,
    files: files.web,
    dev: terminal.dev,
    siteUrl,
  })
  const webAuth = createWebAuth(aina, { rp, limits, argon2, sso })

  return {
    paths: everywhere,
    aina,
    serverSecrets,
    stores,
    gate,
    services,
    invoke,
    visible,
    registry,
    browser,
    terminal,
    automation,
    pointSchedule,
    deletion,
    sweepUploads: async () => {
      await exported.sweep()
      return files.sweep()
    },
    /**
     * main.ts tells us each request's connection address (Bun's requestIP), for the token list's
     * 「來源」. Behind a declared proxy it is the client's address; behind an undeclared one, nothing.
     */
    rememberClientIp(request: Request, ip: string | null) {
      const client = clientAddress(request.headers, ip, site.trustedProxies ?? { kind: 'none' })
      if (client.known) clientIps.set(request, client.ip)
    },
    http: (
      opts: {
        authenticate?: Authenticate
        staticFiles?: StaticHandler[]
        origins?: readonly string[]
        trustedProxies?: TrustedProxies
        /** The port actually bound, when it differs from the configured one (PORT=0). */
        port?: number
      } = {},
    ) =>
      createHttpApp({
        registry,
        invoke,
        authenticate: opts.authenticate ?? authenticate,
        auth: webAuth,
        visitorOf: (secret) => visitorOf(aina, secret),
        visitorInvoke,
        guestBudget,
        connections,
        directories: site.sso ? createDirectory(aina, site.sso, now) : null,
        siteUrl,
        files: files.web,
        exports: exported.web,
        apps: appSite,
        git,
        browser,
        terminal,
        hook: automation.hook,
        visible,
        config: {
          origins: opts.origins ?? site.origins ?? null,
          port: opts.port ?? site.port ?? 3000,
          trustedProxies: opts.trustedProxies ?? site.trustedProxies ?? { kind: 'none' },
          warn: (message) => console.warn(message),
        },
        staticFiles: opts.staticFiles ?? [],
      }),
    /** On a fresh data folder, the link that creates the first admin; null once any account exists. */
    setupLink(base = 'http://localhost'): string | null {
      const token = firstRunSetupLink(aina)
      return token ? linkUrl.setup(base, token) : null
    },
    close() {
      deletion.close()
      automation.close()
      browser.close()
      terminal.close()
      stores.closeAll()
      ainaFile.close()
    },
  }
}

export type Aina = ReturnType<typeof openAina>

/**
 * How to reach the browser program, or why there is none. With AINA_BROWSER_SOCKET it runs beside aina
 * (compose); otherwise aina starts it when it is first needed, and only if there is a Chromium to run.
 */
function browserLink(
  env: Record<string, string | undefined> | null,
  opts: { users: string; siteUrl: string; opened: () => readonly OpenedAddress[] },
  onEvent: Parameters<typeof createLink>[1],
) {
  if (!env || env.AINA_BROWSER?.trim() === 'off') return 'off'
  const socket = env.AINA_BROWSER_SOCKET?.trim() || null
  if (!socket && !findChromium(env.AINA_CHROMIUM || null)) return 'no_chromium'
  const origins = env.AINA_ORIGIN || opts.siteUrl
  // Beside aina, the browser program sees only this folder, which has to exist to be mounted.
  mkdirSync(opts.users, { recursive: true, mode: 0o700 })
  return createLink(
    { socket, ownSocket: ownSocketPath('browser'), users: opts.users, origins, env, opened: opts.opened },
    onEvent,
  )
}

/**
 * How to reach the terminal program. With AINA_TERMINAL_SOCKET it runs beside aina (compose). On a Mac,
 * where projects are kept apart less well, aina starts it itself, and only when told to.
 */
function terminalLink(
  env: Record<string, string | undefined> | null,
  opts: { workspaces: string; siteUrl: string },
  ...on: Parameters<TerminalDeps['connect']>
) {
  const socket = env?.AINA_TERMINAL_SOCKET?.trim() || null
  const here = env?.AINA_TERMINAL?.trim() === 'macos' && process.platform === 'darwin'
  if (!env || (!socket && !here)) return 'off'
  const origins = env.AINA_ORIGIN || opts.siteUrl
  // Beside aina, the terminal program sees only this folder, which has to exist to be mounted.
  mkdirSync(opts.workspaces, { recursive: true, mode: 0o700 })
  return createTerminalLink(
    { socket, ownSocket: ownSocketPath('terminal'), workspaces: opts.workspaces, origins, env },
    ...on,
  )
}

/**
 * aina.db for a server command, which may run while the server does. It never migrates or creates
 * the file, and runs `fn` in one BEGIN IMMEDIATE transaction that first checks the schema is the one
 * this build expects. See rationale.md, "Server commands and aina.db".
 */
export function inAinaDb<T>(
  dataDir: string,
  fn: (aina: AinaDb) => T,
): { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string } {
  const path = dataPaths(dataDir).ainaDb
  if (!existsSync(path)) return { ok: false, message: text.cli.noDatabase(path) }
  const db = openDb(path)
  try {
    const aina = createAinaDb(db)
    return db.tx(() =>
      migrationState(db, loadMigrations(srcRoot, 'aina')).pending.length > 0
        ? { ok: false as const, message: text.cli.pendingMigrations }
        : { ok: true as const, value: fn(aina) },
    )
  } finally {
    db.close()
  }
}
