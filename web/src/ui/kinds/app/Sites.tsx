import { text } from '../../../text'

const t = text.app.sites

/** The sites, to tick one by one for whoever has the link. Among some they were `given`, the others are marked. */
export function VisitorSiteList({
  sites,
  given,
  ticked,
  onTick,
}: {
  sites: readonly string[]
  given: readonly string[]
  ticked: readonly string[]
  onTick: (site: string, on: boolean) => void
}) {
  return (
    <fieldset className="app-visitor-sites">
      <legend className="aina-label">{t.visitors}</legend>
      {sites.map((site) => (
        <label key={site}>
          <input type="checkbox" checked={ticked.includes(site)} onChange={(e) => onTick(site, e.target.checked)} />
          <span className="app-uses-name">{site}</span>
          {given.length && !given.includes(site) ? <span className="app-uses-added">{t.notGiven}</span> : null}
        </label>
      ))}
      <p className="app-version-meta">{t.warning}</p>
    </fieldset>
  )
}
