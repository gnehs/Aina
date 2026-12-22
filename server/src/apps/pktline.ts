/** Git's wire format: lines with their length in four hex digits in front, and 0000 between sections. */
export const flush = Buffer.from('0000')
const longest = 65_520 - 5

export function pkt(content: string | Uint8Array): Buffer {
  const body = Buffer.from(content as Uint8Array)
  return Buffer.concat([Buffer.from((body.length + 4).toString(16).padStart(4, '0')), body])
}

/** 1: the answer git reads. 2: text it shows whoever ran it. */
export function side(band: 1 | 2, content: string | Uint8Array): Buffer {
  const body = Buffer.from(content as Uint8Array)
  const parts: Buffer[] = []
  for (let at = 0; at < body.length; at += longest) {
    parts.push(pkt(Buffer.concat([Buffer.from([band]), body.subarray(at, at + longest)])))
  }
  return Buffer.concat(parts)
}

export type Command = { readonly from: string; readonly to: string; readonly ref: string }
export type Request = {
  readonly commands: readonly Command[]
  readonly capabilities: ReadonlySet<string>
  /** Where the pack begins. */
  readonly end: number
}

/** The first section of a push: which refs should move. null when this is not one, or it is not all here yet. */
export function readCommands(body: Buffer): Request | null {
  const commands: Command[] = []
  let capabilities = new Set<string>()
  for (let at = 0; ; ) {
    const size = Number.parseInt(body.toString('latin1', at, at + 4), 16)
    if (at + 4 > body.length || Number.isNaN(size)) return null
    if (size === 0) return { commands, capabilities, end: at + 4 }
    if (size < 4 || at + size > body.length) return null
    const line = body.toString('utf8', at + 4, at + size)
    const [what = '', caps = ''] = line.split('\0')
    if (caps) capabilities = new Set(caps.trim().split(' '))
    const m = what.trimEnd().match(/^([0-9a-f]{40}) ([0-9a-f]{40}) (\S+)$/)
    if (!m) return null
    commands.push({ from: m[1] ?? '', to: m[2] ?? '', ref: m[3] ?? '' })
    at += size
  }
}
