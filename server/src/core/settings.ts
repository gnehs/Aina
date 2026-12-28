/**
 * Every setting of the server, once. The settings pages, their checks, the `settings` command and the
 * guide's table are all made from this. To add one: a row here, and its words in core/text.ts. An
 * environment variable read anywhere without being listed here fails settings-env.test.ts.
 *
 * A value is written the same way everywhere: in the environment, in aina.db, on the command line and on
 * the sockets to the programs beside aina. Only `read` and `given` below give it a meaning.
 */
import { parseTrustedProxies, type TrustedProxies } from './client-address'
import { parseIp } from './ip'
import { type Language, languageOf, languages, original } from './languages'
import { settingValueWords as words } from './text-programs'

export type SettingPage = 'general' | 'login' | 'address' | 'files' | 'browser' | 'terminal' | 'network'
/** Who acts on it. The two programs may run in containers of their own, with an environment of their own. */
export type SettingUser = 'aina' | 'browser' | 'terminal'
/**
 * now         at once.
 * new_ones    what starts from now on; what runs is left alone.
 * raised_now  a higher limit at once; a lower one when what runs has ended, so nobody loses anything.
 * next_start  when the browser, or the project's place in the terminal, starts the next time.
 */
export type SettingApplies = 'now' | 'new_ones' | 'raised_now' | 'next_start'
export type SettingUnit = 'mb' | 'seconds' | 'minutes' | 'browsers' | 'commands' | 'processes' | 'requests'

export type Read<V> = { readonly value: V; readonly text: string } | { readonly problem: string }
type Type<V> = {
  /** What a person enters. `text` is the one way to write it. */
  readonly read: (raw: string) => Read<V>
  /**
   * What the environment says, where that is read otherwise: most of it was accepted before there were
   * pages. null: it cannot be meant. undefined: it says nothing about this.
   */
  readonly given?: (raw: string, name: string) => string | null | undefined
} & (
  | { readonly kind: 'switch' | 'text' | 'url' | 'origins' | 'proxies' | 'servers' | 'timezone' | 'secret' }
  | { readonly kind: 'number'; readonly unit: SettingUnit; readonly min: number; readonly max: number }
  | { readonly kind: 'choice'; readonly options: readonly string[] }
)
export type SettingKind = Type<unknown>['kind']

type Row<V> = {
  readonly page: SettingPage
  readonly type: Type<V>
  /** Its value when nobody says anything. */
  readonly default: string
  /** Where the environment may name it: the first that is set counts. `…_FILE` names a file that holds it. */
  readonly env: readonly string[]
  readonly by: readonly SettingUser[]
  readonly applies: SettingApplies
  /** Folded away on the page. */
  readonly advanced?: true
}
const row = <V>(r: Row<V>): Row<V> => r

const onOff: Type<boolean> = {
  kind: 'switch',
  read: (raw) => (raw === 'on' || raw === 'off' ? { value: raw === 'on', text: raw } : { problem: words.onOff }),
}

/** Whole numbers from people. The environment may also have said 0.5 minutes, or more than a page offers. */
const number = (o: { unit: SettingUnit; min: number; max: number }): Type<number> => ({
  kind: 'number',
  ...o,
  read(raw) {
    const written = raw.trim()
    const n = Number(written)
    if (!/^\d{1,12}$/.test(written) || n < o.min || n > o.max) return { problem: words.number(o.min, o.max) }
    return { value: n, text: String(n) }
  },
  given: (raw) => (Number.isFinite(Number(raw)) && Number(raw) > 0 ? String(Number(raw)) : null),
})

const maxText = 200
const words200 = (raw: string): string | { readonly problem: string } => {
  const written = raw.trim()
  if (written.length > maxText) return { problem: words.tooLong(maxText) }
  return /\p{C}/u.test(written) ? { problem: words.oddCharacters } : written
}
/** null when it is left empty. */
const maybe: Type<string | null> = {
  kind: 'text',
  read(raw) {
    const written = words200(raw)
    return typeof written === 'string' ? { value: written || null, text: written } : written
  },
}
const named: Type<string> = {
  kind: 'text',
  read(raw) {
    const written = words200(raw)
    if (typeof written !== 'string') return written
    return written ? { value: written, text: written } : { problem: words.empty }
  },
}

/** An identity service's address, without the part every client adds itself. */
const issuer: Type<string | null> = {
  kind: 'url',
  read(raw) {
    const written = raw.trim().replace(/(\/\.well-known\/openid-configuration)?\/*$/, '')
    if (!written) return { value: null, text: '' }
    if (written.length > 500 || !/^https?:\/\//.test(written) || !URL.canParse(written))
      return { problem: words.issuer }
    const { username, password, search, hash } = new URL(written)
    return username || password || search || hash ? { problem: words.issuer } : { value: written, text: written }
  },
}

const splitList = (raw: string) => raw.split(',').flatMap((s) => s.trim() || [])
const maxListed = 20

const readOrigin = (raw: string): string | null => {
  const written = raw.replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(written) || !URL.canParse(written)) return null
  const { origin, href } = new URL(written)
  return href === `${origin}/` ? origin : null
}
/** The first is the one links use. Empty: only this machine's own names. */
const origins: Type<readonly string[]> = {
  kind: 'origins',
  read(raw) {
    const value: string[] = []
    for (const entry of splitList(raw)) {
      const origin = readOrigin(entry)
      if (!origin) return { problem: words.origin(entry) }
      if (!value.includes(origin)) value.push(origin)
    }
    return value.length > maxListed ? { problem: words.tooMany(maxListed) } : { value, text: value.join(',') }
  },
  // An entry that is no address does not keep the others from working.
  given: (raw) => [...new Set(splitList(raw).flatMap((o) => readOrigin(o) ?? []))].join(',') || null,
}

const proxies: Type<TrustedProxies> = {
  kind: 'proxies',
  read(raw) {
    const written = splitList(raw).join(',')
    const value = written.length > 1000 ? null : parseTrustedProxies(written)
    if (!value || (value.kind === 'hops' && value.hops > 10)) return { problem: words.proxies }
    return { value, text: value.kind === 'none' ? '' : written }
  },
}

/** DNS servers by address: a name would need a DNS server first. */
const servers: Type<readonly string[]> = {
  kind: 'servers',
  read(raw) {
    const value = splitList(raw)
    const bad = value.find((s) => {
      const [, v6, v4] = s.match(/^\[(.+)\](?::\d{1,5})?$|^([\d.]+)(?::\d{1,5})?$/) ?? []
      return !parseIp(v6 ?? v4 ?? s)
    })
    if (bad !== undefined) return { problem: words.server(bad) }
    return value.length > maxListed ? { problem: words.tooMany(maxListed) } : { value, text: value.join(',') }
  },
}

const timezone: Type<string | null> = {
  kind: 'timezone',
  read(raw) {
    const written = raw.trim()
    if (!written) return { value: null, text: '' }
    try {
      new Intl.DateTimeFormat('en', { timeZone: written })
      return { value: written, text: written }
    } catch {
      return { problem: words.timezone }
    }
  },
}

const choice = <const O extends readonly string[]>(options: O): Type<O[number]> => ({
  kind: 'choice',
  options,
  read: (raw) => (options.includes(raw) ? { value: raw as O[number], text: raw } : { problem: words.choice(options) }),
})

/** What it holds goes to whoever uses it, and into no answer, record or log. */
const secret: Type<string | null> = {
  kind: 'secret',
  read(raw) {
    const written = raw.trim()
    if (written.length > 2000 || /\p{Cc}/u.test(written)) return { problem: words.secret }
    return { value: written || null, text: written }
  },
}

const mb = (min: number, max: number) => number({ unit: 'mb', min, max })
/** aina refuses to start with a size it cannot read, where the programs beside it go on with the default. */
const fileMb = (max: number): Type<number> => ({
  ...mb(1, max),
  given: (raw) => (/^[1-9]\d{0,8}$/.test(raw) ? raw : null),
})
const minutes = number({ unit: 'minutes', min: 1, max: 1440 })
const seconds = (max: number) => number({ unit: 'seconds', min: 1, max })

/** The server side of apps (docs/decisions/28), which the terminal's container runs. */
const backendRow = <V>(r: Omit<Row<V>, 'page' | 'by'>): Row<V> => row({ page: 'terminal', by: ['terminal'], ...r })
const both = ['browser', 'terminal'] as const

/**
 * The environment names it as systems do too: `ja_JP.UTF-8`. What the system says was not meant for Aina, so one
 * that Aina does not speak says nothing. In AINA_LANGUAGE it is a mistake.
 */
const language: Type<Language> = {
  ...choice(languages),
  given: (raw, name) => languageOf(raw) ?? (name === 'AINA_LANGUAGE' ? null : undefined),
}

export const serverSettings = {
  language: row({
    page: 'general',
    type: language,
    default: original,
    env: ['AINA_LANGUAGE', 'LC_ALL', 'LANG'],
    by: ['aina', ...both],
    applies: 'now',
  }),
  origins: row({
    page: 'address',
    type: origins,
    default: '',
    env: ['AINA_ORIGIN'],
    by: ['aina', ...both],
    applies: 'now',
  }),
  trusted_proxies: row({
    page: 'address',
    type: proxies,
    default: '',
    env: ['AINA_TRUSTED_PROXIES'],
    by: ['aina'],
    applies: 'now',
  }),

  'sso.issuer': row({
    page: 'login',
    type: issuer,
    default: '',
    env: ['AINA_OIDC_ISSUER'],
    by: ['aina'],
    applies: 'now',
  }),
  'sso.client_id': row({
    page: 'login',
    type: maybe,
    default: '',
    env: ['AINA_OIDC_CLIENT_ID'],
    by: ['aina'],
    applies: 'now',
  }),
  'sso.client_secret': row({
    page: 'login',
    type: secret,
    default: '',
    env: ['AINA_OIDC_CLIENT_SECRET', 'AINA_OIDC_CLIENT_SECRET_FILE'],
    by: ['aina'],
    applies: 'now',
  }),
  'sso.name': row({
    page: 'login',
    type: named,
    default: 'SSO',
    env: ['AINA_OIDC_NAME'],
    by: ['aina'],
    applies: 'now',
  }),
  'sso.group': row({
    page: 'login',
    type: maybe,
    default: '',
    env: ['AINA_OIDC_GROUP'],
    by: ['aina'],
    applies: 'now',
    advanced: true,
  }),
  'sso.admin_group': row({
    page: 'login',
    type: maybe,
    default: '',
    env: ['AINA_OIDC_ADMIN_GROUP'],
    by: ['aina'],
    applies: 'now',
    advanced: true,
  }),

  'files.max_mb': row({
    page: 'files',
    type: fileMb(1024 ** 2),
    default: '2048',
    env: ['AINA_MAX_FILE_MB'],
    by: ['aina'],
    applies: 'now',
  }),
  'files.project_mb': row({
    page: 'files',
    type: fileMb(100 * 1024 ** 2),
    default: '51200',
    env: ['AINA_MAX_PROJECT_FILES_MB'],
    by: ['aina'],
    applies: 'now',
  }),

  'pictures.cache_mb': row({
    page: 'files',
    type: fileMb(100 * 1024 ** 2),
    default: '2048',
    env: ['AINA_PICTURES_CACHE_MB'],
    by: ['aina'],
    applies: 'now',
  }),

  'maps.on': row({
    page: 'files',
    type: onOff,
    default: 'on',
    env: ['AINA_MAPS'],
    by: ['aina'],
    applies: 'now',
  }),
  'maps.cache_mb': row({
    page: 'files',
    type: fileMb(100 * 1024 ** 2),
    default: '5120',
    env: ['AINA_MAPS_CACHE_MB'],
    by: ['aina'],
    applies: 'now',
  }),

  'browser.on': row({
    page: 'browser',
    // Anything but `off` has always meant on.
    type: { ...onOff, given: (raw) => (raw === 'off' ? 'off' : 'on') },
    default: 'on',
    env: ['AINA_BROWSER'],
    by: ['aina'],
    applies: 'now',
  }),
  'browser.max': row({
    page: 'browser',
    type: number({ unit: 'browsers', min: 1, max: 50 }),
    default: '4',
    env: ['AINA_BROWSER_MAX'],
    by: ['browser'],
    applies: 'new_ones',
  }),
  'browser.max_per_person': row({
    page: 'browser',
    type: number({ unit: 'browsers', min: 1, max: 50 }),
    default: '2',
    env: ['AINA_BROWSER_MAX_PER_PERSON'],
    by: ['browser'],
    applies: 'new_ones',
  }),
  'browser.memory_mb': row({
    page: 'browser',
    type: mb(512, 65_536),
    default: '4096',
    env: ['AINA_BROWSER_MEMORY_MB'],
    by: ['browser'],
    applies: 'raised_now',
  }),
  'browser.idle_minutes': row({
    page: 'browser',
    type: minutes,
    default: '10',
    env: ['AINA_BROWSER_IDLE_MINUTES'],
    by: ['browser'],
    applies: 'now',
  }),
  'browser.gpu': row({
    page: 'browser',
    type: choice(['off', 'auto', 'intel', 'nvidia']),
    default: 'off',
    env: ['AINA_BROWSER_GPU'],
    by: ['browser'],
    applies: 'next_start',
    advanced: true,
  }),

  'terminal.on': row({
    page: 'terminal',
    // `macos` agrees to the weaker separation of a Mac (docs/decisions/16-terminal.md). A plain `on` does not.
    type: { ...onOff, given: (raw) => ({ off: 'off', macos: 'on' })[raw] },
    default: 'on',
    env: ['AINA_TERMINAL'],
    by: ['aina'],
    applies: 'now',
  }),
  'terminal.commands': row({
    page: 'terminal',
    type: number({ unit: 'commands', min: 1, max: 50 }),
    default: '4',
    env: ['AINA_TERMINAL_COMMANDS'],
    by: ['terminal'],
    applies: 'new_ones',
  }),
  'terminal.minutes': row({
    page: 'terminal',
    type: minutes,
    default: '10',
    env: ['AINA_TERMINAL_MINUTES'],
    by: ['terminal'],
    applies: 'new_ones',
  }),
  'terminal.max_minutes': row({
    page: 'terminal',
    type: minutes,
    default: '60',
    env: ['AINA_TERMINAL_MAX_MINUTES'],
    by: ['terminal'],
    applies: 'new_ones',
  }),
  'terminal.memory_mb': row({
    page: 'terminal',
    type: mb(128, 262_144),
    default: '2048',
    env: ['AINA_TERMINAL_MEMORY_MB'],
    by: ['terminal'],
    applies: 'raised_now',
  }),
  'terminal.disk_mb': row({
    page: 'terminal',
    type: mb(100, 10 * 1024 ** 2),
    default: '10240',
    env: ['AINA_TERMINAL_DISK_MB'],
    by: ['terminal'],
    applies: 'raised_now',
  }),
  'terminal.idle_minutes': row({
    page: 'terminal',
    type: minutes,
    default: '30',
    env: ['AINA_TERMINAL_IDLE_MINUTES'],
    by: ['terminal'],
    applies: 'now',
  }),
  'terminal.processes': row({
    page: 'terminal',
    type: number({ unit: 'processes', min: 20, max: 10_000 }),
    default: '200',
    env: ['AINA_TERMINAL_PROCESSES'],
    by: ['terminal'],
    applies: 'raised_now',
    advanced: true,
  }),
  'terminal.min_free_mb': row({
    page: 'terminal',
    type: mb(100, 1024 ** 2),
    default: '1024',
    env: ['AINA_TERMINAL_MIN_FREE_MB'],
    by: ['terminal'],
    applies: 'now',
    advanced: true,
  }),

  'backend.on': backendRow({ type: onOff, default: 'on', env: ['AINA_APP_BACKEND'], applies: 'now' }),
  'backend.memory_mb': backendRow({
    // Bun does not start with less, and some values between are refused too: the program tries what is set.
    type: mb(320, 4096),
    default: '512',
    env: ['AINA_APP_BACKEND_MEMORY_MB'],
    applies: 'new_ones',
  }),
  'backend.total': backendRow({
    // As many as compose.yaml has folders for their temporary files.
    type: number({ unit: 'processes', min: 1, max: 16 }),
    default: '16',
    env: ['AINA_APP_BACKEND_TOTAL'],
    applies: 'now',
  }),
  'backend.per_app': backendRow({
    type: number({ unit: 'processes', min: 1, max: 16 }),
    default: '8',
    env: ['AINA_APP_BACKEND_PER_APP'],
    applies: 'now',
    advanced: true,
  }),
  'backend.requests': backendRow({
    type: number({ unit: 'requests', min: 1, max: 200 }),
    default: '20',
    env: ['AINA_APP_BACKEND_REQUESTS'],
    applies: 'now',
    advanced: true,
  }),
  'backend.queue_seconds': backendRow({
    type: seconds(30),
    default: '10',
    env: ['AINA_APP_BACKEND_QUEUE_SECONDS'],
    applies: 'now',
    advanced: true,
  }),
  'backend.answer_seconds': backendRow({
    type: seconds(300),
    default: '30',
    env: ['AINA_APP_BACKEND_ANSWER_SECONDS'],
    applies: 'new_ones',
    advanced: true,
  }),
  'backend.stream_minutes': backendRow({
    type: number({ unit: 'minutes', min: 1, max: 60 }),
    default: '5',
    env: ['AINA_APP_BACKEND_STREAM_MINUTES'],
    applies: 'new_ones',
    advanced: true,
  }),
  'backend.after_seconds': backendRow({
    type: seconds(300),
    default: '30',
    env: ['AINA_APP_BACKEND_AFTER_SECONDS'],
    applies: 'new_ones',
    advanced: true,
  }),
  'backend.scheduled_minutes': backendRow({
    type: number({ unit: 'minutes', min: 1, max: 60 }),
    default: '5',
    env: ['AINA_APP_BACKEND_SCHEDULED_MINUTES'],
    applies: 'new_ones',
    advanced: true,
  }),
  'backend.cpu_seconds': backendRow({
    type: number({ unit: 'seconds', min: 2, max: 3600 }),
    default: '60',
    env: ['AINA_APP_BACKEND_CPU_SECONDS'],
    applies: 'new_ones',
    advanced: true,
  }),
  'backend.threads': backendRow({
    type: number({ unit: 'processes', min: 32, max: 1000 }),
    default: '64',
    env: ['AINA_APP_BACKEND_THREADS'],
    applies: 'new_ones',
    advanced: true,
  }),

  'network.dns': row({
    page: 'network',
    type: servers,
    default: '',
    // The second is what it was called while only the browser had it.
    env: ['AINA_DNS', 'AINA_BROWSER_DNS'],
    // Aina's own automations use it too. The page shows what the programs say, which may have been given their own.
    by: both,
    applies: 'now',
  }),
  'network.timezone': row({
    page: 'network',
    type: timezone,
    default: '',
    env: ['TZ'],
    by: both,
    applies: 'next_start',
  }),
}

export type SettingId = keyof typeof serverSettings
export type SettingValue<I extends SettingId> = (typeof serverSettings)[I] extends Row<infer V> ? V : never
/** Values by setting, each written the one way. */
export type SettingTexts = Readonly<Partial<Record<SettingId, string>>>
/** What an environment says of the settings, and the variable each was read from. */
export type GivenSettings = {
  readonly values: SettingTexts
  readonly names: Readonly<Partial<Record<SettingId, string>>>
}

export const settingIds = Object.keys(serverSettings) as SettingId[]
export const isSettingId = (id: string): id is SettingId => Object.hasOwn(serverSettings, id)
/** The row, for whoever handles settings one like the other. */
export const settingRow = (id: SettingId): Row<unknown> => serverSettings[id]
/** The program beside aina whose setting this is. null: aina acts on it too, so its own environment counts. */
export const programOf = (id: SettingId): 'browser' | 'terminal' | null => {
  const { by } = settingRow(id)
  return by.includes('aina') ? null : (by.find((b) => b !== 'aina') ?? null)
}

/** What the environment says of these settings, where it says something usable. `problems` are the rest. */
export function givenBy(
  env: Readonly<Record<string, string | undefined>>,
  by: SettingUser,
  readFile: (path: string) => string = () => '',
): GivenSettings & { readonly problems: readonly { id: SettingId; name: string; raw: string }[] } {
  const values: Partial<Record<SettingId, string>> = {}
  const names: Partial<Record<SettingId, string>> = {}
  const problems: { id: SettingId; name: string; raw: string }[] = []
  for (const id of settingIds) {
    const { type, env: known, by: users } = settingRow(id)
    const name = known.find((n) => env[n]?.trim())
    if (!name || !users.includes(by)) continue
    const written = env[name]?.trim() ?? ''
    const raw = name.endsWith('_FILE') ? readFile(written).trim() : written
    const read = type.given ? type.given(raw, name) : textOf(type.read(raw))
    if (read === undefined) continue
    if (read === null) problems.push({ id, name, raw })
    else {
      values[id] = read
      names[id] = name
    }
  }
  return { values, names, problems }
}
const textOf = (r: Read<unknown>) => ('problem' in r ? null : r.text)

/** The meaning of a value that is already known to be good: read by `read`, or let through by `given`. */
export function meaning<I extends SettingId>(id: I, written: string): SettingValue<I> {
  const { type } = settingRow(id)
  if (type.kind === 'number') return Number(written) as SettingValue<I>
  const read = type.read(written)
  if ('problem' in read) throw new Error(`setting ${id} is not readable`)
  return read.value as SettingValue<I>
}

/** For a program beside aina: what a page set, else its own environment, else the default. */
export function settingsOf(env: Readonly<Record<string, string | undefined>>, by: SettingUser) {
  const { values, names } = givenBy(env, by)
  return {
    given: { values, names },
    under(set: SettingTexts) {
      return <I extends SettingId>(id: I): SettingValue<I> =>
        meaning(id, set[id] ?? values[id] ?? settingRow(id).default)
    },
  }
}

/** What each may be on its own but not together. */
export function togetherWrong(
  value: <I extends SettingId>(id: I) => SettingValue<I>,
): Partial<Record<SettingId, string>> {
  return {
    ...(value('terminal.minutes') > value('terminal.max_minutes')
      ? { 'terminal.minutes': words.longerThanMost(value('terminal.max_minutes')) }
      : {}),
    ...(value('files.max_mb') > value('files.project_mb')
      ? { 'files.max_mb': words.largerThanProject(value('files.project_mb')) }
      : {}),
    ...(value('sso.issuer') && !value('sso.client_id') ? { 'sso.client_id': words.clientId } : {}),
  }
}

/**
 * What only the start of the server can decide, and why no page can change it (core/text.ts says it in
 * words). `where` is where to change it. Everything else belongs in the table above.
 */
export const startupSettings = {
  data: { env: ['AINA_DATA'], shown: true },
  ports: { env: ['PORT', 'AINA_PORT'], shown: true },
  owner: { env: ['PUID', 'PGID', 'UMASK'], shown: true },
  master_key: { env: ['AINA_MASTER_KEY_FILE', 'AINA_MASTER_KEY'], shown: true, secret: ['AINA_MASTER_KEY'] },
  sockets: {
    env: [
      ...['AINA_BROWSER_SOCKET', 'AINA_BROWSER_USERS'],
      ...['AINA_TERMINAL_SOCKET', 'AINA_TERMINAL_WORKSPACES', 'AINA_TERMINAL_RUNTIME'],
      ...['AINA_BACKEND_SOCKET', 'AINA_BACKEND_RUNTIME'],
    ],
    shown: true,
  },
  chromium: { env: ['AINA_CHROMIUM'], shown: true },
  allow_private: {
    env: ['AINA_BROWSER_ALLOW_PRIVATE', 'AINA_TERMINAL_ALLOW_PRIVATE', 'AINA_AUTOMATION_ALLOW_PRIVATE'],
    shown: true,
  },
  graphics_driver: {
    env: ['AINA_H264', 'LIBVA_DRIVER_NAME', 'NVIDIA_DRIVER_CAPABILITIES', 'RENDER_GID', 'RENDER_NODE'],
    shown: false,
  },
  system: {
    env: ['PATH', 'HOME', 'TMPDIR', 'XDG_RUNTIME_DIR', 'FONTCONFIG_PATH', 'NODE_ENV', 'AINA_TERMINAL_KIT'],
    shown: false,
  },
  development: {
    env: ['AINA_BACKEND', 'AINA_FAILPOINT', 'AINA_NPM_REGISTRY', 'COMPOSE_PROFILES'],
    shown: false,
  },
} as const satisfies Record<
  string,
  { readonly env: readonly string[]; readonly shown: boolean; readonly secret?: readonly string[] }
>
export type StartupId = keyof typeof startupSettings
