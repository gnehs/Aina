/**
 * Drawing pages with a graphics card, when there is one and it works. Off unless asked for. Chromium is
 * asked what it really uses (its own GPU feature status), because adding flags proves nothing; and when
 * the card's process keeps dying, browsers started later go without it.
 *
 * Chromium encodes the JPEGs of the picture stream on the CPU either way. What the card saves goes to sending
 * more of them (chrome.ts).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import type { Cdp, Json } from './cdp'
import type { GraphicsReport } from './protocol'

const vendors = { intel: '0x8086', nvidia: '0x10de' } as const

const onLinux = process.platform === 'linux'
/**
 * Chromium on Linux cannot sandbox a GPU process that draws WebGL in software (its threads are running
 * by the time it tries), and that process works on whatever a page hands it. Without the software
 * drawing the sandbox holds, and a browser without a card has no WebGL.
 */
const noSoftwareGl = onLinux ? ['--disable-software-rasterizer'] : []
const cpuOnly = ['--disable-gpu', '--disable-accelerated-video-decode', ...noSoftwareGl]
/** ANGLE over the card's own driver. No sandbox switch is ever part of this. */
const cardFlags = (vendor: 'intel' | 'nvidia' | null): string[] => [
  ...noSoftwareGl,
  '--ignore-gpu-blocklist',
  '--enable-gpu-rasterization',
  // Not Vulkan: with NVIDIA's driver it keeps the GPU process out of its sandbox (seen on an RTX 5060 Ti).
  ...(vendor ? ['--use-angle=gl-egl'] : []),
  ...(vendor === 'intel' ? ['--enable-features=AcceleratedVideoDecodeLinuxGL'] : []),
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
  // NVIDIA first: on a UHD 730 the GPU process cannot enter its sandbox, it seems for the threads Mesa's driver starts.
  const order = asked === 'auto' ? (['nvidia', 'intel'] as const) : [asked]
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
  function giveUp(note: 'gpu_crashed' | 'not_used' | 'not_sandboxed', features: GraphicsReport['features'] = {}) {
    usable = false
    report = { ...report, using: 'cpu', features, device: '', note }
    say()
  }
  const quietly = (p: Promise<void>) => void p.catch(() => undefined)

  return {
    report: () => report,
    /** Whether there is a card to make H.264 with. On its own from what Chromium does with the card. */
    films: asked !== 'off' && (!onLinux || card === 'nvidia'),
    flags: (): readonly string[] => (usable ? cardFlags(card) : cpuOnly),
    /**
     * Before the first page opens: whether this browser may go on. A card's driver can keep the GPU
     * process out of its sandbox, and then the card is given up, never the sandbox.
     */
    async mayGoOn(cdp: Cdp): Promise<boolean> {
      if (!usable || !onLinux) return true
      for (const until = Date.now() + 5_000; Date.now() < until; await Bun.sleep(50)) {
        const { gpu } = await cdp.send('SystemInfo.getInfo')
        const { auxAttributes } = gpu as { auxAttributes?: Json }
        // Until its GPU process has started, Chromium says `gl=none`.
        if (/gl=(?!none)/.test(String(auxAttributes?.glImplementationParts ?? ''))) {
          if (auxAttributes?.sandboxed === true) return true
          break
        }
      }
      giveUp('not_sandboxed')
      return false
    },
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
