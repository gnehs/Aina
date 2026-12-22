/**
 * Drawing pages with a graphics card, when there is one and it works. Off unless asked for. Chromium is
 * asked what it really uses (its own GPU feature status), because adding flags proves nothing; and when
 * the card's process keeps dying, browsers started later go without it.
 *
 * The picture stream is not faster for it: Chromium encodes those JPEGs on the CPU either way.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import type { Cdp, Json } from './cdp'
import type { GraphicsReport } from './protocol'

const vendors = { intel: '0x8086', nvidia: '0x10de' } as const

const cpuOnly = ['--disable-gpu', '--disable-accelerated-video-decode']
/** ANGLE over the card's own driver. No sandbox switch is ever part of this. */
const cardFlags = (vendor: 'intel' | 'nvidia' | null): string[] => [
  '--ignore-gpu-blocklist',
  '--enable-gpu-rasterization',
  ...(vendor === 'intel' ? ['--use-angle=gl-egl', '--enable-features=AcceleratedVideoDecodeLinuxGL'] : []),
  // No screen is attached, so Vulkan must not ask the driver for one.
  ...(vendor === 'nvidia' ? ['--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface'] : []),
]

function linuxCard(asked: 'auto' | 'intel' | 'nvidia'): 'intel' | 'nvidia' | null {
  const nodes = existsSync('/dev/dri') ? readdirSync('/dev/dri').filter((n) => n.startsWith('renderD')) : []
  const present = nodes.flatMap((n) => {
    try {
      return [readFileSync(`/sys/class/drm/${n}/device/vendor`, 'utf8').trim()]
    } catch {
      return []
    }
  })
  if (existsSync('/dev/nvidiactl')) present.push(vendors.nvidia)
  const order = asked === 'auto' ? (['intel', 'nvidia'] as const) : [asked]
  return order.find((v) => present.includes(vendors[v])) ?? null
}

export function createGraphics(asked: GraphicsReport['asked'], log: (message: string) => void) {
  let report: GraphicsReport = {
    asked,
    using: asked === 'off' ? 'cpu' : 'unknown',
    features: {},
    device: '',
    note: 'none',
  }
  const onLinux = process.platform === 'linux'
  const card = asked === 'off' || !onLinux ? null : linuxCard(asked)
  let usable = asked !== 'off' && (!onLinux || card !== null)
  if (asked !== 'off' && !usable) report = { ...report, using: 'cpu', note: 'no_device' }
  let failures = 0

  const say = () => {
    const parts = [`graphics: asked ${report.asked}`, `using ${report.using}`, `note ${report.note}`]
    if (report.device) parts.push(`device ${report.device}`)
    for (const f of ['gpu_compositing', 'rasterization', 'video_decode']) {
      if (report.features[f]) parts.push(`${f} ${report.features[f]}`)
    }
    log(parts.join(', '))
  }
  if (!usable) say()

  /** Asks a browser what it draws with. Chromium gives up on a card whose process died three times, and says so. */
  async function look(cdp: Cdp, settled: boolean): Promise<void> {
    if (!usable) return
    const { gpu } = await cdp.send('SystemInfo.getInfo')
    const { featureStatus, devices } = gpu as { featureStatus?: Json; devices?: readonly Json[] }
    const features = Object.fromEntries(Object.entries(featureStatus ?? {}).map(([k, v]) => [k, String(v)]))
    const device = String(devices?.[0]?.deviceString || devices?.[0]?.vendorString || '')
    if (features.gpu_compositing === 'enabled') {
      const first = report.using !== 'gpu'
      report = { ...report, using: 'gpu', features, device, note: 'none' }
      if (first) say()
    } else if (settled) giveUp(report.using === 'gpu' ? 'gpu_crashed' : 'not_used', features)
  }
  /** Browsers started from now on do not try the card again; starting the program anew does. */
  function giveUp(note: 'gpu_crashed' | 'not_used', features: GraphicsReport['features'] = {}) {
    usable = false
    report = { ...report, using: 'cpu', features, device: '', note }
    say()
  }
  const quietly = (p: Promise<void>) => void p.catch(() => undefined)

  return {
    report: () => report,
    flags: (): readonly string[] => (usable ? cardFlags(card) : cpuOnly),
    /** A browser just started. Its GPU process may still be starting too, so only the second look counts against it. */
    started(cdp: Cdp) {
      for (const [ms, settled] of [
        [800, false],
        [4000, true],
      ] as const) {
        setTimeout(() => quietly(look(cdp, settled)), ms).unref()
      }
    },
    /** While a browser runs on the card: does it still? */
    again(cdp: Cdp) {
      if (report.using === 'gpu') quietly(look(cdp, true))
    },
    /** A whole browser that ran on the card crashed. After the second, the card is left alone. */
    crashed() {
      if (usable && ++failures >= 2) giveUp('gpu_crashed')
    },
  }
}
export type Graphics = ReturnType<typeof createGraphics>
