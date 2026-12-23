/** Which outside sites a version asks for, and which of those its owner agreed to (docs/decisions/46). */
import type { App, Version } from './store'

export const notAgreed = (app: App, version: Pick<Version, 'sites'>) =>
  version.sites.filter((site) => !app.sites.agreed.includes(site))

/** Where a version's pages may go now. */
export const reachedBy = (app: App, version: Pick<Version, 'sites'> | null) =>
  version?.sites.filter((site) => app.sites.agreed.includes(site)) ?? []

export type SiteRow = {
  readonly site: string
  readonly agreed: boolean
  /** A version that names it, which agreeing is about. null: none of those looked at does. */
  readonly version: Version | null
}

/** Every site the versions on show ask for, then those agreed to that none of them names any more. */
export function siteRows(app: App, versions: readonly (Version | null | undefined)[]): SiteRow[] {
  const asked = new Map<string, Version>()
  for (const v of versions) for (const site of v?.sites ?? []) if (!asked.has(site)) asked.set(site, v as Version)
  const rest = app.sites.agreed.filter((site) => !asked.has(site))
  return [...asked.keys(), ...rest].map((site) => ({
    site,
    agreed: app.sites.agreed.includes(site),
    version: asked.get(site) ?? null,
  }))
}
