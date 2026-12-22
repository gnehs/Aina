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
  ...(process.platform === 'linux' ? [vendor === 'nvidia' ? '--use-angle=vulkan' : '--use-angle=gl-egl'] : []),
  ...(vendor === 'intel' ? ['--enable-features=AcceleratedVideoDecodeLinuxGL,VaapiIgnoreDriverChecks'] : []),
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
  const card = asked === 'off' ? null : process.platform === 'linux' ? linuxCard(asked) : null
  let usable = asked !== 'off' && (process.platform !== 'linux' || card !== null)
  if (asked !== 'off' && !usable) report = { ...report, using: 'cpu', note: 'no_device' }
  let failures = 0

  const say = () =>
    log(
      `graphics: asked ${report.asked}, using ${report.using}${report.device ? ` (${report.device})` : ''}, note ${report.note}`,
    )
  if (!usable) say()

  return {
    report: () => report,
    flags: (): readonly string[] => (usable ? cardFlags(card) : cpuOnly),
    /** Asks a browser that just started what it draws with. */
    started(cdp: Cdp) {
      if (!usable) return
      void (async () => {
        const { gpu } = await cdp.send('SystemInfo.getInfo')
        const { featureStatus, devices } = gpu as { featureStatus?: Json; devices?: readonly Json[] }
        const features = Object.fromEntries(Object.entries(featureStatus ?? {}).map(([k, v]) => [k, String(v)]))
        const using = features.gpu_compositing === 'enabled' ? 'gpu' : 'cpu'
        const device = String(devices?.[0]?.deviceString || devices?.[0]?.vendorString || '')
        const changed = report.using !== using
        report = { ...report, using, features, device, note: using === 'gpu' ? 'none' : 'not_used' }
        if (changed) say()
      })().catch(() => undefined)
    },
    /** A browser that ran on the card crashed. After the second, the card is left alone until a restart. */
    crashed() {
      if (!usable || ++failures < 2) return
      usable = false
      report = { ...report, using: 'cpu', note: 'gpu_crashed' }
      say()
    },
  }
}
export type Graphics = ReturnType<typeof createGraphics>
