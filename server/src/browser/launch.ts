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

/**
 * `--no-sandbox` and `--disable-gpu-sandbox` never belong here, and neither does a debugging port:
 * host.test.ts looks at the running processes for them.
 */
export const chromiumFlags = (opts: { dir: string; proxyPort: number; graphics: readonly string[] }): string[] => [
  '--headless=new',
  '--remote-debugging-pipe',
  `--user-data-dir=${opts.dir}`,
  `--window-size=${viewport.width},${viewport.height}`,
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
function clearStaleLock(dir: string) {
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

export function launchChromium(
  exe: string,
  opts: { dir: string; proxyPort: number; graphics: readonly string[] },
): ChildProcess {
  mkdirSync(join(opts.dir, 'Default'), { recursive: true, mode: 0o700 })
  clearStaleLock(opts.dir)
  const prefs = join(opts.dir, 'Default', 'Preferences')
  if (!existsSync(prefs)) writeFileSync(prefs, JSON.stringify(preferences), { mode: 0o600 })
  // No environment beyond what Chromium needs: nothing of aina's settings or secrets.
  const env: Record<string, string> = { LANG: 'zh_TW.UTF-8', TZ: process.env.TZ ?? 'Asia/Taipei' }
  for (const name of ['PATH', 'HOME', 'TMPDIR', 'XDG_RUNTIME_DIR', 'FONTCONFIG_PATH', 'LIBVA_DRIVER_NAME']) {
    const value = process.env[name]
    if (value) env[name] = value
  }
  return spawn(exe, chromiumFlags(opts), { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], env })
}
