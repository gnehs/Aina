/**
 * Aina is often opened at a plain HTTP address on a home network. There browsers leave out what they keep
 * for HTTPS and localhost, and code that uses it works on the developer's machine and breaks at home. Only
 * the files below may name such a thing: they know what to do without it.
 */
import { expect, test } from 'bun:test'

const allowed: ReadonlySet<string> = new Set([
  // Copies and reads by other means, or says that it cannot.
  'web/src/ui/clipboard.ts',
  // Passkeys: the pages say why there are none, and offer the other ways to log in.
  'web/src/api/auth.ts',
  // Notifications: does nothing without them, and the settings say why there are none.
  'web/src/state/push.ts',
  // Runs in an app's server side, never in a page.
  'sdk/src/backend.ts',
])

const secureOnly = [
  /\bnavigator\??\.(bluetooth|canShare|clipboard|credentials|geolocation|getBattery|gpu|hid|locks|mediaDevices|requestMIDIAccess|serial|serviceWorker|setAppBadge|share|storage|usb|userAgentData|wakeLock|xr)\b/,
  /\bcrypto\??\.(randomUUID|subtle)\b/,
  /\bshow(Directory|OpenFile|SaveFile)Picker\b/,
  /\b(caches|cookieStore|documentPictureInPicture|Notification)\??\./,
  /\bnew (EyeDropper|Notification|PaymentRequest|SharedArrayBuffer)\b/,
  /\b(ClipboardItem|PublicKeyCredential)\b/,
]

/** Without its comments, which may say what is missing. */
const code = (source: string, loader: 'ts' | 'tsx') =>
  new Bun.Transpiler({ loader, logLevel: 'error' }).transformSync(source)
const uses = (source: string, loader: 'ts' | 'tsx' = 'ts') =>
  secureOnly.flatMap((what) => code(source, loader).match(what)?.[0] ?? [])

const root = new URL('../..', import.meta.url).pathname
const files = [...new Bun.Glob('{web,sdk,ui}/src/**/*.{ts,tsx}').scanSync(root)].filter((f) => !/\.test\.tsx?$/.test(f))

test('only the shared files use what a plain HTTP page does not have', async () => {
  expect(files.length).toBeGreaterThan(100)
  const found: Record<string, string[]> = {}
  for (const file of files) {
    const names = uses(await Bun.file(root + file).text(), file.endsWith('x') ? 'tsx' : 'ts')
    if (names.length) found[file] = names
  }
  expect(
    Object.keys(found)
      .filter((f) => !allowed.has(f))
      .map((f) => `${f}: ${found[f]}`),
  ).toEqual([])
  expect([...allowed].filter((f) => !found[f])).toEqual([])
})

test('a mention in a comment is fine, a use is not', () => {
  expect(uses('// navigator.clipboard is missing\nexport const a = crypto.getRandomValues(b)')).toEqual([])
  expect(uses('export const go = () => window.navigator.clipboard?.writeText("x")')).toEqual(['navigator.clipboard'])
  expect(uses('export const id = crypto.randomUUID()')).toEqual(['crypto.randomUUID'])
})
