/** Where the map data is: the newest daily build of the world by Protomaps. */
import { z } from 'zod'

const builds = 'https://build-metadata.protomaps.dev/builds.json'
const BuildsSchema = z.array(z.object({ key: z.string(), uploaded: z.string() }))
const keepMs = 60 * 60_000

/** The address to cut from, asked for once an hour. Throws when it cannot be found out. */
export type MapSource = () => Promise<string>

export function protomapsSource(
  get: (url: string, init: { signal: AbortSignal }) => Promise<Response> = fetch,
  now: () => number = Date.now,
): MapSource {
  let kept: { readonly url: string; readonly until: number } | undefined
  return async () => {
    if (kept && now() < kept.until) return kept.url
    const response = await get(builds, { signal: AbortSignal.timeout(20_000) })
    if (!response.ok) throw new Error(`the list of map builds: HTTP ${response.status}`)
    const newest = BuildsSchema.parse(await response.json())
      .filter((b) => /^\d{8}\.pmtiles$/.test(b.key))
      .sort((a, b) => a.uploaded.localeCompare(b.uploaded))
      .at(-1)
    if (!newest) throw new Error('the list of map builds is empty')
    kept = { url: `https://build.protomaps.com/${newest.key}`, until: now() + keepMs }
    return kept.url
  }
}
