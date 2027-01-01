import { existsSync, mkdirSync, statfsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { remakeAvatar } from './account/avatar/remake'
import { createAbout, readCommit, readVersion } from './actions/about'
import { createAddresses } from './actions/addresses'
import { createAppCalls } from './actions/app-calls'
import { type AppConnections, createAppConnections } from './actions/app-connections'
import { createAutomation } from './actions/automation'
import { createAvatars } from './actions/avatars'
import { createBackends } from './actions/backends'
import { type BrowserDeps, createBrowser } from './actions/browser'
import { type ActionDef, mutates } from './actions/define'
import { createDeletion, nothing } from './actions/deletion'
import { createExports } from './actions/exports'
import { createFaces, viewerOf } from './actions/faces'
import { createFiles, type FileLimits } from './actions/files'
import { createInvoke, createVisitorInvoke, type Invoke, visibleTo } from './actions/invoke'
import { createMapCache, type MapTiming } from './actions/map-cache'
import { type MapSource, protomapsSource } from './actions/map-source'
import { allowedPrivately, createOutbound, type Outbound, type OutboundOptions } from './actions/outbound'
import { createPersonas } from './actions/personas'
import { createPictureCache, type MakeSmaller, type PictureTiming } from './actions/picture-cache'
import { createPush, type PushTiming } from './actions/push'
import { createSecrets } from './actions/secrets'
import type { CredentialOps } from './actions/services'
import { createServices, writeMetaFor } from './actions/services'
import { createSettingsAdmin } from './actions/settings'
import { createStarters } from './actions/starters'
import { createTerminal, type TerminalDeps } from './actions/terminal'
import { createUsage } from './actions/usage'
import { createAppSite } from './adapters/apps'
import { uploadFinisher } from './adapters/files'
import { createGitRoutes } from './adapters/git'
import { createGuestBudget, type GuestBudget } from './adapters/guest-budget'
import { type Authenticate, createHttpApp, localOrigins, type StaticHandler } from './adapters/http'
import { builds } from './apps/builds'
import { createDrawing } from './apps/drawing/draw'
import { pointsToKeep } from './apps/published'
import { createApps } from './apps/service'
import { createAppPages } from './auth/apps'
import { automationCaller, automationSession } from './auth/automation'
import { feedReaderOf } from './auth/calendar-feeds'
import { createConnections } from './auth/connect'
import { createDirectory } from './auth/directory'
import { resumeSession } from './auth/grantee'
import { issueInvite, issueResetLink } from './auth/invites'
import { createLimits, loginLimits } from './auth/limits'
import { firstRunSetupLink, loginStands } from './auth/logins'
import { registrationOptions, relyingParty, verifyRegistration } from './auth/passkeys'
import { checkPassword, createArgon2Queue } from './auth/passwords'
import { agentSessionFromToken } from './auth/session'
import { type SsoOptions, sameSso, ssoConfigOf, ssoPolicy } from './auth/sso'
import { createSsoNow } from './auth/sso-now'
import { issueAgentToken, issueScimToken } from './auth/tokens'
import { visitorOf } from './auth/view-links'
import { createWebAuth } from './auth/web'
import type { BackendRunner } from './backend/contract'
import { createBackendRunner } from './backend/runner'
import { findChromium } from './browser/launch'
import { createLink } from './browser/link'
import { isSession, principalOf, type Session } from './core/actor'
import { clientAddress, type TrustedProxies } from './core/client-address'
import { Abort, fail } from './core/errors'
import type { ProjectId, TokenId } from './core/ids'
import { type Language, original } from './core/languages'
import { httpsOrigin } from './core/origins'
import type { OpenedAddress } from './core/reach'
import { settingWords } from './core/setting-words'
import { givenBy, isSettingId, meaning, type SettingTexts, startupSettings } from './core/settings'
import { currentLanguage, inLanguage } from './core/speaking'
import { text } from './core/text'
import { isPast } from './core/time'
import { createGate } from './gate/gate'
import { feedFile } from './kinds/database/calendar-feed'
import { createFilesShown, hasFolder, locateFile, placeUnder, refuseIfFull } from './kinds/files/library'
import { smallerMaker } from './kinds/files/smaller/make'
import { loadMigrations, migrate, migrationState, preMigrationCopier, srcRoot } from './migrations/migrate'
import { everyOwnName, type Told } from './programs/config'
import { ownSocketPath } from './programs/serve'
import { registry, resolveTable, trackedTables, visitorReads } from './registry'
import { createSnapshots, recoverPoints } from './snapshots/engine'
import { createPointSchedule } from './snapshots/schedule'
import type { AddressUse } from './store/addresses'
import { type AinaDb, createAinaDb } from './store/aina-db'
import { settleAgentTools } from './store/built-in-tools'
import { dataPaths, folderMode, pathsOfExisting } from './store/paths'
import { liveBuildsIn } from './store/point-builds'
import { createProjectStores } from './store/project-store'
import { createServerSecrets } from './store/server-secrets'
import { besideOf, createServerSettings, type ServerSettings } from './store/server-settings'
import { openDb } from './store/sqlite'
import { createVault, loadMasterKey, type Vault } from './store/vault'
import { npmUrl } from './terminal/door'
import { createLink as createTerminalLink } from './terminal/link'

const MB = 1024 * 1024
type Env = Readonly<Record<string, string | undefined>>

/** Packages come from npm. A script that checks apps without a network may stand in for it, on this machine only. */
function testNpm(at: string | undefined, production: boolean): string | undefined {
  if (at && production) throw new Error(text.cli.npmInProduction)
  if (at && !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(at)) throw new Error(text.cli.badNpm)
  return at || undefined
}

/** The server's language as far as the environment says, for before its settings can be read. */
export const languageIn = (env: Env): Language => meaning('language', givenBy(env, 'aina').values.language ?? original)

/** What must be known before aina.db is opened. All other settings are in core/settings.ts. */
export function configFromEnv(env: Env = process.env) {
  return {
    dataDir: env.AINA_DATA ?? join(import.meta.dir, '..', '..', 'data'),
    port: Number(env.PORT ?? 3000),
    npm: testNpm(env.AINA_NPM_REGISTRY?.trim(), env.NODE_ENV === 'production'),
  }
}

/** Where people open Aina: the first of its addresses, else localhost on the port actually bound. */
export const publicUrl = (origins: readonly string[], port: number) => origins[0] ?? `http://localhost:${port}`

/** On a Mac, where projects are kept apart less well, the terminal is off until someone says so. */
const defaultsHere = (env: Env, terminalElsewhere: boolean): SettingTexts => ({
  'terminal.on': terminalElsewhere || env.AINA_TERMINAL_SOCKET?.trim() ? 'on' : 'off',
})

/**
 * What the environment says and nobody can mean stops the start, as it always has: going on with a default
 * would quietly be another server than the one that was asked for. What pages stored never does.
 */
function refuseBadEnv(settings: ServerSettings) {
  const [bad] = settings.unreadableEnv()
  if (bad) throw new Error(text.cli.badEnv(bad.name, bad.raw, settingWords[bad.id].label))
  const [issuer, client] = [settings.now('sso.issuer'), settings.now('sso.client_id')]
  if (issuer.from === 'env' && client.from !== 'stored' && !client.text) throw new Error(text.cli.missingOidcClientId)
}

/** The pages a one-time link opens; adapters/http.ts serves them. */
export const linkUrl = {
  login: (base: string, token: string) => `${base}/auth/login/${token}`,
  reset: (base: string, token: string) => `${base}/auth/reset/${token}`,
  setup: (base: string, token: string) => `${base}/auth/setup/${token}`,
}

/** Request → connection address, filled by main.ts before routing. Requests are dropped with the map entry. */
const clientIps = new WeakMap<Request, string>()
const tokenTouchEveryMs = 10 * 60_000

export type SiteOptions = {
  /** What the server was started with. The settings pages beat it, item by item. */
  env?: Env
  /** Settings that beat the environment. Tests say theirs this way. */
  given?: SettingTexts
  port?: number
  now?: () => Date
  /** Another npm, for tests. */
  npm?: string | undefined
  /** Shorter waits for tests. */
  ssoTiming?: SsoOptions['timing']
  /** Free space files must leave on the disk. */
  reserveBytes?: number
  /** Where the master key comes from when it is not the data folder's own file (store/vault.ts). Else `env`. */
  masterKey?: Env
  /** The environment of the browser part. Else `env`; with neither there is none (tests that do not need it). */
  browser?: Env
  /** Another way to the browser program. Tests give one that answers by itself. */
  browserLink?: BrowserDeps['connect']
  /** What runs the server side of apps instead of the program beside the terminal's. Only for tests. */
  backendRunner?: BackendRunner
  /** What answers their calls to other services, for tests of what is handed to it. */
  appConnections?: AppConnections
  /** The same two for the terminal. */
  terminal?: Env
  terminalLink?: TerminalDeps['connect']
  /** How automations and secrets reach other services. */
  outbound?: Partial<Omit<OutboundOptions, 'opened' | 'own'>>
  /** Built-in maps (docs/decisions/79): another program and source of map data, and shorter waits, for tests. */
  maps?: {
    program?: string
    source?: MapSource
    timing?: Partial<MapTiming>
  }
  /** Smaller pictures (docs/decisions/80): what stands in for the child that makes them, and waits, for tests. */
  pictures?: {
    make?: MakeSmaller
    timing?: Partial<PictureTiming>
  }
  /** The same for push notifications, and what stands in for the push services in tests. */
  push?: {
    send?: Outbound['send']
    outbound?: Partial<Omit<OutboundOptions, 'opened' | 'own'>>
    timing?: PushTiming
  }
  /** Free space on the disk holding a folder. Tests give their own. */
  freeBytes?: (dir: string) => number
  /** How much of the server people without an account may take. Tests give less. */
  guestBudget?: GuestBudget
  /** How often the browser and the terminal check that who runs something still may. Tests check more often. */
  sweepMs?: number
  /** Where the commit of this build is written, instead of beside the code. Only for tests. */
  commitFile?: string
  /** How the live databases are opened. Only tests give their own, which does not wait for the disk. */
  openDb?: typeof openDb | undefined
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

/** A folder this build cannot read stops the start here, before even a missing master key is made in it. */
function refuseOtherVersions(ainaDb: string): void {
  if (!existsSync(ainaDb)) return
  // What a stop halfway left in the -wal stays there too. Without one, SQLite cannot open it read-only.
  const db = openDb(ainaDb, existsSync(`${ainaDb}-wal`) ? 'readonly' : 'readwrite')
  try {
    migrationState(db, loadMigrations(srcRoot, 'aina'))
  } finally {
    db.close()
  }
}

/**
 * Assembly: aina.db → project stores → gate. Everything that needs a connection gets it injected here.
 * Opening runs pending migrations (with the pre-migration copy) and moves any events or outbox rows a
 * crash left behind. Settings are asked for each time they are needed, so a change counts at once.
 */
export function openAina(dataDir: string, site: SiteOptions = {}) {
  const now = site.now ?? (() => new Date())
  /** One for everybody without an account, whichever kind of link they came with. */
  const guestBudget = site.guestBudget ?? createGuestBudget()
  const env = site.env ?? {}
  const everywhere = dataPaths(dataDir)
  mkdirSync(everywhere.root, { recursive: true, mode: folderMode })
  refuseOtherVersions(everywhere.ainaDb)
  // Before anything is migrated: with a wrong key the server does not start and touches nothing.
  const vault = createVault(loadMasterKey(everywhere.masterKey, site.masterKey ?? env))
  const open = site.openDb ?? openDb
  const ainaFile = open(everywhere.ainaDb)
  // What is deleted from it, a project's rows above all, does not stay readable in the file.
  ainaFile.run('PRAGMA secure_delete = ON')
  const paths = pathsOfExisting(everywhere, (id) => aina.project(id) !== null)
  migrate(ainaFile, loadMigrations(srcRoot, 'aina'), preMigrationCopier(paths.preMigration, 'aina'))
  const aina = createAinaDb(ainaFile)
  const serverSecrets = createServerSecrets(ainaFile, vault)
  const lost = serverSecrets.unreadable()
  if (lost.length)
    console.warn(text.cli.secretsUnreadable(lost.map((id) => (isSettingId(id) ? settingWords[id].label : id))))
  const settings = createServerSettings({
    aina,
    secrets: serverSecrets,
    env,
    given: site.given ?? {},
    defaults: defaultsHere(site.terminal ?? env, site.terminalLink !== undefined),
  })
  refuseBadEnv(settings)
  for (const problem of settings.problems()) console.warn(problem)
  const migrations = { project: loadMigrations(srcRoot, 'project'), log: loadMigrations(srcRoot, 'log') }
  const stores = createProjectStores({
    paths,
    aina,
    openDb: open,
    migrate: (db, kind, label) => {
      migrate(db, migrations[kind], preMigrationCopier(paths.preMigration, label))
    },
    onOpen: (store) => {
      const lost = recoverPoints(store, now)
      if (lost) console.warn(text.cli.lostRestorePoints(store.id, lost))
      apps.follow(store)
      settleAgentTools(aina, store)
    },
  })
  const gate = createGate({ aina, stores, filesShown: createFilesShown(trackedTables) })
  /** The port actually bound, once main.ts knows it (PORT=0 picks one). */
  let port = site.port ?? 3000
  const origins = () => settings.value('origins')
  const openAt = (set: readonly string[]) => (set.length ? set : localOrigins(port))
  const siteUrl = () => publicUrl(origins(), port)
  /** Every host name Aina is opened at. No app may be let out to one of them. */
  const siteHosts = () => openAt(origins()).map((origin) => new URL(origin).hostname)
  /** What aina and the programs beside it may never connect to. */
  const siteNames = () => origins().join(',') || siteUrl()
  /** For a program beside aina: what the pages set of its settings, and where Aina is open. */
  const toldTo = (who: 'browser' | 'terminal') => (): Told => ({
    set: settings.storedFor(who),
    origins: siteNames(),
  })
  /** Made again only when the addresses changed. */
  const perOrigins = <T>(make: (open: readonly string[]) => T) => {
    let last: { readonly set: readonly string[]; readonly port: number; readonly made: T } | null = null
    return () => {
      const set = origins()
      if (last?.set !== set || last.port !== port) last = { set, port, made: make(openAt(set)) }
      return last.made
    }
  }
  const faces = createFaces(aina)
  const ownNow = () => everyOwnName(env, siteNames())
  // Only public addresses: what the pages open inside the network, and AINA_AUTOMATION_ALLOW_PRIVATE, are not for it.
  const pushOutbound = createOutbound({
    allowPrivate: [],
    realDns: () => settings.value('network.dns'),
    timeoutMs: 10_000,
    ...site.push?.outbound,
    own: ownNow(),
    opened: () => [],
  })
  const push = createPush({
    aina,
    gate,
    secrets: serverSecrets,
    send: site.push?.send ?? pushOutbound.send,
    subject: () => httpsOrigin(origins()),
    loginStands: (userId, loginId) => loginStands(aina, userId, loginId, now()),
    now,
    log: (message, error) => console.error(message, error),
    ...(site.push?.timing && { timing: site.push.timing }),
  })
  const drawing = createDrawing()
  const apps = createApps({
    drawing,
    aina,
    gate,
    paths,
    siteUrl,
    siteHosts,
    now,
    npm: site.npm,
    hasFolder,
    // There by the time a version can go live.
    pointBefore: (h, by, app) => snapshots.beforePublish(h, by, app),
    metaFor: (session, action, reason) => writeMetaFor(aina, session, action, reason === null ? {} : { reason }),
    pictured: (session) => (viewerOf(session) ? faces.of(session).actor : null),
    // There by the time a page in development can be open.
    dev: () => terminal.dev,
    tell: push.tell,
    // There by the time a build can be done.
    maps: (project, declared) => maps.prepare(project, declared),
    backend: { problem: () => backends.problem(), tryOut: (code, source) => backends.tryOut(code, source) },
  })
  // In the terminal's container and with its settings, so it is reached and told like the terminal.
  const backendRunner = createBackendRunner(site.terminal ?? site.env ?? null, { told: toldTo('terminal') })
  const backends = createBackends({
    file: (...asked) => files.web.serve(...asked),
    runner: site.backendRunner ?? backendRunner,
    // There, like `invoke`, by the time a request can come in.
    connections: { send: (...call) => (site.appConnections ?? appConnections).send(...call) },
    apps: apps.web,
    invoke: () => invoke,
    action: (name) => registry.byName(name),
    sweepMs: site.sweepMs ?? 5_000,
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
    pointsGone: apps.prune,
  })
  // The schedule is the platform acting on every project, not a session, so it reaches stores directly.
  const pointSchedule = createPointSchedule({
    snapshots,
    projects: () => aina.projectSummaries().map((p) => p.id),
    store: (id) => stores.get(id),
    now,
    keep: pointsToKeep,
  })
  let closed = false
  let tidying: ReturnType<typeof tidyProjects> | null = null
  /** Old versions of apps, project by project (docs/decisions/73). Comes back with what went wrong. */
  async function tidyProjects(): Promise<{ id: ProjectId; error: unknown }[]> {
    const failed: { id: ProjectId; error: unknown }[] = []
    for (const { id } of aina.projectSummaries()) {
      if (closed) break
      try {
        const store = stores.get(id)
        for (const error of await snapshots.platform.learnBuilds(store)) failed.push({ id, error })
        await apps.tidy(store)
      } catch (error) {
        // Deleted, or the server stopped, while it was being looked at.
        if (!closed && !aina.wasDeleted(id)) failed.push({ id, error })
      }
    }
    return failed
  }
  const rp = perOrigins(relyingParty)
  const limits = createLimits(loginLimits, () => now().getTime())
  const connections = createConnections(aina, { limits, now })
  const argon2 = createArgon2Queue()
  // Without the secret it was given, SSO is as good as not set up, and so closes no other way in.
  const ssoConfig = () => (settings.isBroken('sso.client_secret') ? null : ssoConfigOf(settings.value))
  const sso = createSsoNow(aina, ssoConfig, {
    limits,
    log: (message) => console.warn(message),
    ...(site.ssoTiming ? { timing: site.ssoTiming } : {}),
  })
  const credentials: CredentialOps = {
    hashPassword: argon2.hash,
    checkPassword: (userId, password) => checkPassword({ aina, limits, argon2 }, userId, password),
    passkeys() {
      const party = rp()
      return (
        party && {
          rpId: party.id,
          options: (account) => registrationOptions(aina, party, account, 'register', null),
          async register(userId, response, name) {
            const verified = await verifyRegistration(aina, party, response, 'register')
            if (!verified || verified.challenge.userId !== userId) return false
            aina.insertPasskey({ ...verified.passkey, userId, name, at: now().toISOString() })
            return true
          },
        }
      )
    },
    sso() {
      const config = sso.now()?.config
      if (!config) return null
      const { issuer, name, group, adminGroup } = config
      return { issuer, name, group, adminGroup, confirmedForMs: ssoPolicy.confirmedForMs }
    },
    issueScimToken: (issuer, by) => issueScimToken(aina, issuer, by),
    issueInvite: (by, opts) => issueInvite(aina, by, opts),
    issueResetLink: (by, userId) => issueResetLink(aina, userId, by),
    issueToken: (agentId, opts) =>
      issueAgentToken(aina, agentId, {
        ...(opts.name === null ? {} : { name: opts.name }),
        ...(opts.expiresAt === null ? {} : { expiresAt: opts.expiresAt }),
      }),
  }
  const fileLimits: FileLimits = {
    get maxFileBytes() {
      return settings.value('files.max_mb') * MB
    },
    get maxProjectBytes() {
      return settings.value('files.project_mb') * MB
    },
    reserveBytes: site.reserveBytes ?? 512 * MB,
  }
  const freeBytes = site.freeBytes ?? diskFree
  const files = createFiles({
    aina,
    gate,
    paths,
    siteUrl,
    now,
    limits: fileLimits,
    freeBytes,
    resume: (grantee) => resumeSession(aina, grantee, now()),
    locate: locateFile,
    prepareFolder(tx, app, folder) {
      placeUnder(tx, app, folder)
      if (!app.replace) refuseIfFull(tx)
    },
  })
  const pictures = createPictureCache({
    dir: join(paths.cache, 'pictures'),
    make: site.pictures?.make ?? smallerMaker(),
    maxBytes: () => settings.value('pictures.cache_mb') * MB,
    freeBytes,
    reserveBytes: fileLimits.reserveBytes,
    exists: (id) => aina.project(id) !== null,
    now,
    log: (message, error) => console.error(message, error),
    timing: site.pictures?.timing,
  })
  const avatars = createAvatars({
    aina,
    files: files.web,
    remake: remakeAvatar,
    tooSoon(id, personasOf) {
      const all = personasOf ? [{ kind: 'personaAvatars' as const, id: personasOf }] : []
      const taken = limits.take([{ kind: 'avatar', id }, ...all])
      return taken.ok ? null : taken.retryAfterMs
    },
    now,
    siteUrl,
    resume: (grantee) => resumeSession(aina, grantee, now()),
  })
  const exported = createExports({
    aina,
    gate,
    paths,
    siteUrl,
    now,
    reserveBytes: fileLimits.reserveBytes,
    freeBytes,
    resume: (grantee) => resumeSession(aina, grantee, now()),
  })
  const openTo = (who: keyof AddressUse) => () =>
    aina.addresses.all().flatMap(({ host, ports, ...use }) => (use[who] ? [{ host, ports }] : []))
  const addresses = createAddresses(aina, () => {
    browser.addressesChanged(openTo('browser')())
    void terminal.addressesChanged()
    void outbound.recheck()
  })
  // `invoke` exists by the time a program beside aina has a file to hand in.
  const finishUpload: BrowserDeps['finishUpload'] = async (session, projectId, id, reason, as) => {
    const done = await uploadFinisher({ files: files.web, invoke, registry })(session, projectId, {
      id,
      meta: { reason, taskId: null, model: null, as },
    })
    if (!done) return fail.notFound()
    if (!done.ok) throw new Abort(done.error)
    return (done.value as { id: string }).id
  }
  const browser = createBrowser({
    aina,
    gate,
    faces,
    files,
    apps,
    // Like `invoke`, there by the time a page can be open.
    tryOut: (...asked) => appSite.tryOut(...asked),
    reaches: (...asked) => appSite.reaches(...asked),
    resume: (grantee) => resumeSession(aina, grantee, now()),
    finishUpload,
    tell: push.tell,
    secrets: () => secrets.onPages,
    users: paths.users,
    connect:
      site.browserLink ??
      ((...hears) =>
        browserLink(
          site.browser ?? site.env ?? null,
          { users: paths.users, told: toldTo('browser'), opened: openTo('browser') },
          ...hears,
        )),
    settle: () => void backends.settle(),
    on: () => settings.value('browser.on'),
    told: toldTo('browser'),
    log: (message) => console.warn(message),
    sweepMs: site.sweepMs,
  })
  const git = createGitRoutes(apps)
  const terminal = createTerminal({
    aina,
    faces,
    stores,
    gate,
    files,
    repo: apps.code.main,
    git: async (grantee, projectId, request, path) => {
      const session = resumeSession(aina, grantee, now(), { kind: 'git' })
      return session && git(session, request, projectId, path)
    },
    npm: apps.npmAs(npmUrl),
    resume: (grantee) => resumeSession(aina, grantee, now()),
    finishUpload,
    connect:
      site.terminalLink ??
      ((onEvent, onClose) =>
        terminalLink(
          site.terminal ?? site.env ?? null,
          { workspaces: paths.workspaces, told: toldTo('terminal') },
          onEvent,
          onClose,
        )),
    on: () => settings.value('terminal.on'),
    told: toldTo('terminal'),
    hasFolder: (id) => existsSync(join(paths.workspaces, id)),
    log: (message) => console.error(message),
    sweepMs: site.sweepMs,
  })
  const outbound = createOutbound({
    allowPrivate: allowedPrivately(env),
    realDns: () => settings.value('network.dns'),
    ...site.outbound,
    own: ownNow(),
    opened: openTo('automation'),
  })
  const secrets = createSecrets({
    ...{ aina, stores, gate, vault, outbound, now },
    browserOpened: () => aina.addresses.all().filter((a) => a.browser),
  })
  const appConnections = createAppConnections({
    ...{ aina, stores, vault, outbound, now, secrets, faces, apps: apps.project },
    log: (message) => console.error(message),
  })
  const automation = createAutomation({
    ...{ aina, stores, gate, vault, secrets, outbound, siteUrl, now },
    tell: push.tell,
    apps: { unattended: apps.web.unattended, backends, session: automationSession, caller: automationCaller },
    log: (message, error) => console.error(message, error),
  })
  const maps = createMapCache({
    aina,
    dir: join(paths.cache, 'maps'),
    on: () => settings.value('maps.on'),
    maxBytes: () => settings.value('maps.cache_mb') * MB,
    program: site.maps?.program ?? 'pmtiles',
    source: site.maps?.source ?? protomapsSource(),
    live: () =>
      aina.projectSummaries().flatMap(({ id }) => {
        try {
          const store = stores.get(id)
          return [...liveBuildsIn(store.db)].flatMap((b) => Object.values(builds.find(store, b)?.manifest?.maps ?? {}))
        } catch (error) {
          // Being deleted: what it declared may go like anything else.
          console.error(`maps: the apps of ${id} cannot be read`, error)
          return []
        }
      }),
    freeBytes,
    reserveBytes: fileLimits.reserveBytes,
    now,
    log: (message, error) => console.error(message, error),
    timing: site.maps?.timing,
  })
  const deletion = createDeletion({
    aina,
    paths: everywhere,
    keepers: {
      // First: whatever still works on the project then finds it gone.
      stores: stores.forget,
      files: (id, at) => {
        pictures.forget(id)
        return files.forget(id, at)
      },
      apps: apps.forget,
      backends: backends.stopProject,
      browser: browser.forget,
      terminal: terminal.forget,
      automation: automation.forget,
      secrets: secrets.forget,
      appConnections: appConnections.forget,
      // Its rows went with it.
      aina: nothing,
      // Keeps nothing for a project, and asks again before anything is sent.
      push: nothing,
      addresses: nothing,
      connect: nothing,
      // These work on what the stores hand them, only while they are asked to.
      gate: nothing,
      vault: nothing,
      snapshots: nothing,
      exports: nothing,
      drawing: nothing,
      // Not about projects.
      tables: nothing,
      credentials: nothing,
      siteUrl: nothing,
      starters: nothing,
      settings: nothing,
      log: nothing,
      faces: nothing,
      avatars: nothing,
      personas: nothing,
      appCalls: nothing,
      // Holds nothing: what it measures meanwhile is left out of its answer.
      usage: nothing,
      // Belongs to no project: what was cut for one of its apps is any app's.
      maps: nothing,
      about: nothing,
    },
    has: (program) => ({ browser, terminal })[program].exists,
    log: (message, error) => console.error(message, error),
  })
  settings.onChange(() => {
    maps.settingsChanged()
    pictures.settingsChanged()
    void browser.settingsChanged()
    void terminal.settingsChanged()
    backendRunner.settingsChanged()
    outbound.learn(ownNow())
    void outbound.recheck()
    pushOutbound.learn(ownNow())
  })
  const settingsAdmin = createSettingsAdmin({
    aina,
    settings,
    trial: {
      async probe(after, origin) {
        const config = ssoConfigOf(after)
        return config ? sso.probe(config, origin) : { issuer: 'unreachable', client: 'unknown' }
      },
      begin(after, changes, loginId) {
        const config = ssoConfigOf(after)
        return config ? sso.begin(config, changes, loginId) : fail.notFound()
      },
      read(id, loginId) {
        const draft = sso.draft(id, loginId)
        return (
          draft && {
            changes: draft.changes,
            tried: draft.tried,
            madeWith: (after) => sameSso(draft.sso.config, ssoConfigOf(after)),
          }
        )
      },
      drop: sso.drop,
    },
    browser,
    terminal,
    rpId: (at) => relyingParty(at)?.id ?? null,
    openAt,
    startup: () => startupValues(env, { AINA_DATA: paths.root, PORT: String(port) }),
    freeBytes: () => freeBytes(paths.workspaces),
    async beside() {
      const own = besideOf(env)
      const [b, t] = await Promise.all([
        own.browser && soon(browser.account.status()),
        own.terminal && soon(terminal.account.status()),
      ])
      return {
        browser: own.browser && (b?.given ?? own.browser),
        terminal: own.terminal && (t?.given ?? own.terminal),
      }
    },
  })
  const appCalls = createAppCalls({
    aina,
    apps: apps.project,
    resume: (grantee) => resumeSession(aina, grantee, now()),
    // Like `invoke`, there by the time anybody calls.
    site: (...asked) => appSite.call(...asked),
    tick: (...asked) => appSite.tick(...asked),
  })
  const usage = createUsage({
    aina,
    paths,
    terminalFolder: terminal.exists ? terminal.folderBytes : null,
    clearable: terminal.clearableBytes,
  })
  const about = createAbout({
    aina,
    version: readVersion(join(srcRoot, '../../package.json')),
    commit: readCommit(site.commitFile ?? join(srcRoot, '../../commit')),
    browser: browser.account.notReady,
    terminal: terminal.account.notReady,
  })
  const services = createServices({
    usage,
    about,
    maps,
    push,
    appCalls,
    aina,
    stores,
    gate,
    vault,
    snapshots,
    tables: resolveTable,
    credentials,
    siteUrl,
    files: files.project,
    exports: exported.project,
    drawing,
    apps: apps.project,
    backends,
    browser,
    terminal,
    addresses,
    deletion,
    starters: () => starters,
    connect: connections.desk,
    automation,
    secrets,
    appConnections,
    settings: settingsAdmin,
    faces,
    avatars,
    personas: createPersonas({ aina, now }),
    log: (message, error) => console.error(message, error),
  })
  /**
   * docs/decisions/59: people read what they chose, and null leaves it to their browser. Everything else reads
   * what the person it belongs to chose, wherever its own connection says it comes from.
   */
  const languageOf = ({ actor }: Session): Language | null =>
    aina.user(principalOf(actor))?.language ?? (actor.kind === 'human' ? null : settings.value('language'))
  const run = createInvoke({ aina, gate, services })
  /**
   * A process of an app's server ends as soon as something a person did means it should, not at the next sweep,
   * and before they are told that it is done.
   */
  const invoke: Invoke = async (def, session, ...asked) => {
    // Whoever is no session is for `run` to refuse.
    const language = isSession(session) ? languageOf(session) : null
    const outcome = await inLanguage(language ?? currentLanguage(), () => run(def, session, ...asked))
    if (outcome.ok && mutates(def) && !session.app) await backends.settle()
    return outcome
  }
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
    pictures,
    backends,
    dev: terminal.dev,
    maps,
    siteUrl,
    siteHosts,
  })
  const webAuth = createWebAuth(aina, { rp, limits, argon2, sso })

  return {
    paths: everywhere,
    aina,
    serverSecrets,
    settings,
    siteUrl,
    stores,
    gate,
    services,
    invoke,
    visible,
    registry,
    browser,
    terminal,
    automation,
    push,
    backends,
    appConnections,
    pointSchedule,
    maps,
    pictures,
    /** One at a time: whoever asks meanwhile waits for the one that runs. */
    tidyApps() {
      tidying ??= tidyProjects().finally(() => {
        tidying = null
      })
      return tidying
    },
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
      const client = clientAddress(request.headers, ip, settings.value('trusted_proxies'))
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
    ) => {
      const { origins: fixed, trustedProxies } = opts
      port = opts.port ?? port
      outbound.learn(ownNow())
      pushOutbound.learn(ownNow())
      return createHttpApp({
        registry,
        invoke,
        authenticate: opts.authenticate ?? authenticate,
        auth: webAuth,
        visitorOf: (secret) => visitorOf(aina, secret),
        visitorInvoke,
        guestBudget,
        calendarFeed: (secret, floating, origin) => {
          const reader = feedReaderOf(aina, secret)
          const content = reader && services.account.calendarFeeds.read(reader)
          if (!content) return null
          return inLanguage(content.language ?? currentLanguage(), () =>
            feedFile(content, { floating, now: now(), origin }),
          )
        },
        connections,
        directories: createDirectory(aina, () => ssoConfigOf(settings.value), now),
        settle: backends.settle,
        language: { of: languageOf, server: () => settings.value('language') },
        siteUrl,
        files: files.web,
        pictures,
        avatars,
        exports: exported.web,
        apps: appSite,
        git,
        browser,
        terminal,
        hook: automation.hook,
        visible,
        config: {
          origins: fixed ? () => fixed : origins,
          port,
          trustedProxies: trustedProxies ? () => trustedProxies : () => settings.value('trusted_proxies'),
          warn: (message) => console.warn(message),
        },
        staticFiles: opts.staticFiles ?? [],
      })
    },
    /** On a fresh data folder, the link that creates the first admin; null once any account exists. */
    setupLink(base = siteUrl()): string | null {
      const token = firstRunSetupLink(aina)
      return token ? linkUrl.setup(base, token) : null
    },
    close() {
      closed = true
      deletion.close()
      push.stop()
      automation.close()
      maps.stop().catch((e) => console.error('maps: stopping failed', e))
      pictures.stop().catch((e) => console.error('pictures: stopping failed', e))
      backends.stop().catch((e) => console.error(text.cli.backendStopFailed, e))
      browser.close()
      terminal.close()
      stores.closeAll()
      ainaFile.close()
    },
  }
}

export type Aina = ReturnType<typeof openAina>

/** The settings pages do not wait for a program that is not there: compose names its socket either way. */
const soon = <T>(answer: Promise<T>) => Promise.race([answer, Bun.sleep(500).then(() => null)])

/** What only the start decides, for an admin to see. A secret is said to be there and no more. */
function startupValues(env: Env, known: Readonly<Record<string, string>>) {
  const secret: readonly string[] = startupSettings.master_key.secret
  return Object.values(startupSettings).flatMap((s) =>
    s.env.flatMap((name) => {
      const value = known[name] ?? env[name]?.trim()
      return value ? [{ name, value: secret.includes(name) ? null : value }] : []
    }),
  )
}

/**
 * How to reach the browser program, or why there is none. With AINA_BROWSER_SOCKET it runs beside aina
 * (compose); otherwise aina starts it when it is first needed, and only if there is a Chromium to run.
 */
function browserLink(
  env: Env | null,
  opts: { users: string; told: () => Told; opened: () => readonly OpenedAddress[] },
  ...hears: Parameters<BrowserDeps['connect']>
) {
  if (!env) return 'absent'
  const socket = env.AINA_BROWSER_SOCKET?.trim() || null
  if (!socket && !findChromium(env.AINA_CHROMIUM || null)) return 'no_chromium'
  // Beside aina, the browser program sees only this folder, which has to exist to be mounted.
  mkdirSync(opts.users, { recursive: true, mode: 0o700 })
  return createLink({ ...opts, socket, ownSocket: ownSocketPath('browser'), env }, ...hears)
}

/**
 * How to reach the terminal program. With AINA_TERMINAL_SOCKET it runs beside aina (compose). On a Mac,
 * where projects are kept apart less well, aina starts it itself once it is switched on.
 */
function terminalLink(
  env: Env | null,
  opts: { workspaces: string; told: () => Told },
  ...on: Parameters<TerminalDeps['connect']>
) {
  const socket = env?.AINA_TERMINAL_SOCKET?.trim() || null
  if (!env || (!socket && process.platform !== 'darwin')) return 'absent'
  // Beside aina, the terminal program sees only this folder, which has to exist to be mounted.
  mkdirSync(opts.workspaces, { recursive: true, mode: 0o700 })
  return createTerminalLink({ ...opts, socket, ownSocket: ownSocketPath('terminal'), env }, ...on)
}

/** A server command says of a secret that there is one, and can forget it. It never needs the master key. */
const sealedVault: Vault = {
  open: () => 'set',
  seal: () => {
    throw new Error('a server command stores no secret')
  },
}

/**
 * aina.db for a server command, which may run while the server does. It never migrates or creates
 * the file, and runs `fn` in one BEGIN IMMEDIATE transaction that first checks the schema is the one
 * this build expects. See rationale.md, "Server commands and aina.db".
 */
export function inAinaDb<T>(
  dataDir: string,
  env: Env,
  fn: (aina: AinaDb, settings: ServerSettings) => T,
): { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string } {
  const path = dataPaths(dataDir).ainaDb
  if (!existsSync(path)) return { ok: false, message: text.cli.noDatabase(path) }
  const db = openDb(path)
  try {
    const aina = createAinaDb(db)
    const spoken = (settings: ServerSettings) => inLanguage(settings.value('language'), () => fn(aina, settings))
    return db.tx(() =>
      migrationState(db, loadMigrations(srcRoot, 'aina')).pending.length > 0
        ? { ok: false as const, message: text.cli.pendingMigrations }
        : {
            ok: true as const,
            value: spoken(
              createServerSettings({
                aina,
                secrets: createServerSecrets(db, sealedVault),
                env,
                defaults: defaultsHere(env, false),
              }),
            ),
          },
    )
  } finally {
    db.close()
  }
}
