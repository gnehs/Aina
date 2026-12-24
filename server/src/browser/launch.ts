/** Finding and starting Chromium, with everything that could lead around the proxy turned off. */
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const playwrightCache = () => {
  const root =
    process.platform === 'darwin'
      ? join(homedir(), 'Library/Caches/ms-playwright')
      : join(homedir(), '.cache/ms-playwright')
  const builds = existsSync(root) ? readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)) : []
  const app = 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'
  return builds
    .sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)))
    .flatMap((d) =>
      [`chrome-mac-arm64/${app}`, `chrome-mac-x64/${app}`, 'chrome-linux64/chrome', 'chrome-linux/chrome'].map((p) =>
        join(root, d, p),
      ),
    )
}

/** AINA_CHROMIUM names one and nothing else is tried. */
export function findChromium(named: string | null): string | null {
  if (named) return existsSync(named) ? named : null
  const candidates = [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/lib/chromium/chromium',
    '/usr/bin/google-chrome-stable',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ...playwrightCache(),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ]
  return candidates.find((p) => existsSync(p)) ?? null
}

export const viewport = { width: 1280, height: 800 } as const
/** A window is taller than its page by the tabs and the address bar, as in any Chrome. */
export const windowBar = 87
/** Chromium makes no window narrower than this. */
export const narrowestWindow = 500

/** Who the browser says it is. */
export type Identity = {
  readonly userAgent: string
  /** What Chromium leaves empty in its client hints once the user agent is given. */
  readonly hints: Readonly<Record<string, unknown>>
}

const identities = new Map<string, Identity>()

/**
 * Chromium without a window calls itself HeadlessChrome, and sites answer that with other pages or none.
 * This is what the same Chromium says with a window: its true version and system, and still Chromium.
 */
export function identityOf(exe: string): Identity {
  const known = identities.get(exe)
  if (known) return known
  const said = Bun.spawnSync([exe, '--version'], { stderr: 'ignore' }).stdout.toString()
  const version = said.match(/\d+(\.\d+){3}/)?.[0]
  if (!version) throw new Error(`${exe} --version said: ${said.slice(0, 200)}`)
  const major = Number.parseInt(version, 10)
  const mac = process.platform === 'darwin'
  const arm = process.arch === 'arm64'
  const { brand, version: other } = grease(major)
  const list = [
    { brand: 'Chromium', version },
    { brand, version: `${other}.0.0.0` },
  ]
  const identity = {
    userAgent: `Mozilla/5.0 (${mac ? 'Macintosh; Intel Mac OS X 10_15_7' : 'X11; Linux x86_64'}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`,
    hints: {
      fullVersion: version,
      fullVersionList: major % 2 ? list : list.reverse(),
      platform: mac ? 'macOS' : 'Linux',
      platformVersion: mac ? Bun.spawnSync(['sw_vers', '-productVersion']).stdout.toString().trim() : '',
      architecture: arm ? 'arm' : 'x86',
      bitness: '64',
      model: '',
      mobile: false,
    },
  }
  identities.set(exe, identity)
  return identity
}

/** The made-up brand Chromium adds to its list, chosen by its version: the short list has it too. */
function grease(major: number) {
  const marks = [' ', '(', ':', '-', '.', '/', ')', ';', '=', '?', '_']
  const mark = (n: number) => marks[n % marks.length]
  return { brand: `Not${mark(major)}A${mark(major + 1)}Brand`, version: ['8', '99', '24'][major % 3] }
}

/** What Chromium itself must not remember: typed forms and passwords. Logins live in cookies. */
const preferences = {
  autofill: { profile_enabled: false, credit_card_enabled: false },
  credentials_enable_service: false,
  profile: { password_manager_enabled: false },
  webrtc: { ip_handling_policy: 'disable_non_proxied_udp' },
  search: { suggest_enabled: false },
}

const offFeatures = [
  ...['MediaRouter', 'DialMediaRouteProvider', 'OptimizationHints', 'Translate', 'AutofillServerCommunication'],
  ...['InterestFeedContentSuggestions', 'CertificateTransparencyComponentUpdater', 'WebOTP', 'GlobalMediaControls'],
]

type LaunchOptions = {
  readonly dir: string
  readonly proxyPort: number
  readonly graphics: readonly string[]
  readonly timeZone: string | null
  readonly userAgent: string
  /** Where it puts what is temporary, if not where the program's own goes. */
  readonly tmp?: string
}

/**
 * `--no-sandbox` and `--disable-gpu-sandbox` never belong here, and neither does a debugging port:
 * host.test.ts looks at the running processes for them.
 */
export const chromiumFlags = (opts: LaunchOptions): string[] => [
  '--headless=new',
  '--remote-debugging-pipe',
  `--user-data-dir=${opts.dir}`,
  `--user-agent=${opts.userAgent}`,
  // Chromium without a window tells every page that a program drives it. Here often a person does:
  // chrome.ts says so tab by tab.
  '--disable-blink-features=AutomationControlled',
  `--window-size=${viewport.width},${viewport.height + windowBar}`,
  // A container has no mouse, and pages would leave out what shows when one is over it. Agents and people have one.
  '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4',
  // Two dots to a pixel, or pictures of a page never have more than one. chrome.ts asks for fewer when it can.
  '--screen-info={5120x2880 devicePixelRatio=2}',
  // Every connection goes to the proxy, loopback included, and no name can be resolved around it.
  `--proxy-server=http://127.0.0.1:${opts.proxyPort}`,
  '--proxy-bypass-list=<-loopback>',
  '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
  '--disable-quic',
  // Not --force-webrtc-ip-handling-policy: current Chromium ignores it and sends UDP past the proxy.
  '--webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--disable-extensions',
  '--disable-component-extensions-with-background-pages',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-domain-reliability',
  '--disable-client-side-phishing-detection',
  '--disable-sync',
  '--disable-default-apps',
  '--disable-breakpad',
  '--metrics-recording-only',
  '--no-pings',
  '--no-first-run',
  '--no-default-browser-check',
  '--no-service-autorun',
  '--no-startup-window',
  '--mute-audio',
  '--password-store=basic',
  '--use-mock-keychain',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--force-color-profile=srgb',
  '--lang=zh-TW',
  '--accept-lang=zh-TW,zh,en-US,en',
  `--disable-features=${offFeatures.join(',')}`,
  ...opts.graphics,
]

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * Chromium marks a profile in use with a link to `<host>-<pid>`. This program is the only one that opens
 * these folders, so a mark left behind means a browser that was cut off: end it if it still runs, then
 * clear the mark, which would otherwise refuse the profile from a container with a new name.
 */
export function clearStaleLock(dir: string) {
  const lock = join(dir, 'SingletonLock')
  try {
    const pid = Number(readlinkSync(lock).match(/-(\d+)$/)?.[1])
    if (pid > 1 && alive(pid) && commandOf(pid).includes(dir)) process.kill(pid, 'SIGKILL')
  } catch {
    // No lock, the usual case.
  }
  for (const f of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) rmSync(join(dir, f), { force: true })
}

function commandOf(pid: number): string {
  if (process.platform === 'linux') return readFileSync(`/proc/${pid}/cmdline`, 'utf8')
  return Bun.spawnSync(['ps', '-o', 'command=', '-p', String(pid)]).stdout.toString()
}

export function launchChromium(exe: string, opts: LaunchOptions): ChildProcess {
  mkdirSync(join(opts.dir, 'Default'), { recursive: true, mode: 0o700 })
  clearStaleLock(opts.dir)
  const prefs = join(opts.dir, 'Default', 'Preferences')
  if (!existsSync(prefs)) writeFileSync(prefs, JSON.stringify(preferences), { mode: 0o600 })
  // No environment beyond what Chromium needs: nothing of aina's settings or secrets.
  const env: Record<string, string> = {
    // A locale the container does not have counts as none, and a file with a Chinese name can then not be
    // handed to a page. C.UTF-8 is always there; the language comes from LANGUAGE.
    LC_ALL: 'C.UTF-8',
    LANGUAGE: 'zh_TW',
    TZ: opts.timeZone ?? 'Asia/Taipei',
  }
  const { PATH, HOME, TMPDIR, XDG_RUNTIME_DIR, FONTCONFIG_PATH, LIBVA_DRIVER_NAME } = process.env
  const passed = { PATH, HOME, TMPDIR, XDG_RUNTIME_DIR, FONTCONFIG_PATH, LIBVA_DRIVER_NAME }
  for (const [name, value] of Object.entries(passed)) if (value) env[name] = value
  if (opts.tmp) env.TMPDIR = opts.tmp
  return spawn(exe, chromiumFlags(opts), { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'], env })
}
