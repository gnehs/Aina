import { AinaIcon, Button } from '@aina/ui'
import { useState } from 'react'
import { api } from '../../../api/client'
import { reportFailure } from '../../../state/feedback'
import { text } from '../../../text'
import { Confirm } from '../../share/parts'
import { type SiteRow, siteRows } from './reach'
import { type AppStore, useAppState, type Version } from './store'

const t = text.app.sites

/** The sites, one to a line, and what agreeing to them means. */
export function SiteList({ sites, fresh = [] }: { sites: readonly string[]; fresh?: readonly string[] }) {
  return (
    <>
      <ul className="app-uses">
        {sites.map((site) => (
          <li key={site}>
            <AinaIcon name="global" />
            <span className="app-uses-name">{site}</span>
            {fresh.includes(site) ? <span className="app-uses-added">{t.notAgreed}</span> : null}
          </li>
        ))}
      </ul>
      <p className="app-version-meta">{t.warning}</p>
    </>
  )
}

/** The same, to tick one by one for whoever has the link. Among some they were `given`, the others are marked. */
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

/** In the details column: what the app asks to reach, and for the owner, agreeing and taking back. */
export function SitesSection({ store, owner }: { store: AppStore; owner: boolean }) {
  const { app, preview } = useAppState(store)
  const [asking, setAsking] = useState<{ row: SiteRow; agree: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  if (!app) return null
  const live: Version | undefined = app.versions.find((v) => v.live)
  const rows = siteRows(app, [preview, live, app.versions[0]])
  if (!rows.length) return null

  const act = async ({ row, agree }: { row: SiteRow; agree: boolean }) => {
    setBusy(true)
    const target = { projectId: store.projectId, nodeId: store.nodeId }
    try {
      if (!agree) await api.call('apps.withdraw_site', { ...target, site: row.site })
      else if (row.version) {
        await api.call('apps.agree_sites', { ...target, buildId: row.version.buildId, sites: [row.site] })
      }
    } catch (e) {
      reportFailure(e)
    }
    await store.load()
    setBusy(false)
    setAsking(null)
  }

  return (
    <section aria-labelledby="app-sites">
      <h3 id="app-sites" className="block-title">
        {t.title}
      </h3>
      <ul className="app-sites">
        {rows.map((row) => (
          <li key={row.site}>
            <AinaIcon name="global" width={16} height={16} />
            <span className="app-uses-name">
              {row.site}
              <span className="app-version-meta">{row.agreed ? (row.version ? t.agreed : t.unused) : t.notAgreed}</span>
            </span>
            {owner ? (
              <Button
                small
                variant={row.agreed ? 'ghost' : undefined}
                disabled={busy}
                aria-label={row.agreed ? t.withdrawOf(row.site) : t.agreeOf(row.site)}
                onClick={() => setAsking({ row, agree: !row.agreed })}
              >
                {row.agreed ? t.withdraw : t.agree}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {rows.some((row) => !row.agreed) && !owner ? <p className="app-hint">{t.ownerDecides}</p> : null}
      <Confirm
        open={asking?.agree === true}
        title={t.agreeTitle(asking?.row.site ?? '')}
        body={t.warning}
        confirm={t.agree}
        onConfirm={() => asking && void act(asking)}
        onClose={() => setAsking(null)}
      />
      <Confirm
        open={asking?.agree === false}
        title={t.withdrawTitle(asking?.row.site ?? '')}
        body={t.withdrawBody}
        confirm={t.withdraw}
        onConfirm={() => asking && void act(asking)}
        onClose={() => setAsking(null)}
      />
    </section>
  )
}
