/** How large each site is shown, as the person set it. In the profile's folder, so clearing the browser clears it. */
import { readFileSync } from 'node:fs'
import { zoomSteps } from '../core/browse-view'

const mostSites = 200
const isStep = (zoom: unknown): zoom is number => zoomSteps.some((s) => s === zoom)

export const siteOf = (url: string): string => (URL.canParse(url) ? new URL(url).hostname : '')

export function createZooms(path: string, write: (path: string, content: string) => void) {
  const zooms = new Map<string, number>()
  try {
    const saved: unknown = JSON.parse(readFileSync(path, 'utf8'))
    if (Array.isArray(saved)) {
      for (const [site, zoom] of saved) if (typeof site === 'string' && isStep(zoom)) zooms.set(site, zoom)
    }
  } catch {
    // Nothing was ever set.
  }
  return {
    of: (site: string): number => zooms.get(site) ?? 1,
    set(site: string, zoom: number): void {
      if (!site || !isStep(zoom)) return
      zooms.delete(site)
      if (zoom !== 1) zooms.set(site, zoom)
      const [oldest] = zooms.keys()
      if (zooms.size > mostSites && oldest !== undefined) zooms.delete(oldest)
      write(path, JSON.stringify([...zooms]))
    },
    clear: () => zooms.clear(),
  }
}
