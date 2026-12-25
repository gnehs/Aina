/** In the details column: every address the APP asks to reach, the owner's switch for each, and its keys. */
import { Button } from '@aina/ui'
import { useEffect, useRef, useState } from 'react'
import { api } from '../../../api/client'
import { reportFailure } from '../../../state/feedback'
import { text } from '../../../text'
import { SwitchRow } from '../../parts'
import { Confirm } from '../../share/parts'
import { type Act, Kept, Service } from './Connections'
import { hostOf } from './connections-need'
import { Address } from './Moved'
import { reachRows } from './reach'
import { type AppStore, useAppState } from './store'

const t = text.app.reach

export function ReachSection({ store, owner }: { store: AppStore; owner: boolean }) {
  const { app, preview, connections, toConnections } = useAppState(store)
  const [closing, setClosing] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const section = useRef<HTMLElement>(null)

  const live = app?.versions.find((v) => v.live)
  const rows = app ? reachRows(app, [preview, live, app.versions[0]]) : []
  const services = connections?.connections ?? []
  // Someone who may not see the versions still has their own key to paste.
  for (const { url, reach } of services) {
    if (!rows.some((r) => r.address === url)) rows.push({ address: url, reach: reach === 'new' ? 'off' : reach })
  }
  const kept = connections?.kept ?? []
  const shown = rows.length > 0 || kept.length > 0
  // Asked to show the connections, it waits until they are read.
  const ready = shown && (!app?.connects || connections !== null)
  useEffect(() => {
    if (!toConnections || !ready) return
    section.current?.focus()
    store.say({ toConnections: false })
  }, [toConnections, ready, store])
  if (!app || !shown) return null

  const act: Act = async (work) => {
    setBusy(true)
    try {
      await work()
      await store.load()
    } finally {
      setBusy(false)
    }
  }
  const set = (address: string, open: boolean) =>
    act(() => api.call('apps.set_reach', { projectId: store.projectId, nodeId: store.nodeId, address, open })).catch(
      reportFailure,
    )

  return (
    <section ref={section} tabIndex={-1} aria-labelledby="app-reach">
      <h3 id="app-reach" className="block-title">
        {t.title}
      </h3>
      <ul className="app-reach">
        {rows.map(({ address, reach }) => (
          <li key={address} data-address={address} data-reach={reach}>
            {owner ? (
              <SwitchRow
                title={<Address url={address} />}
                hint={t.state[reach]}
                checked={reach === 'open'}
                disabled={busy}
                // Closing lasts, so it is asked first.
                onChange={(on) => (on ? set(address, true) : setClosing(address))}
              />
            ) : (
              <div className="app-reach-said">
                <p>
                  <Address url={address} />
                </p>
                <p className="app-version-meta">{t.state[reach]}</p>
              </div>
            )}
            {owner && reach === 'new' ? (
              <Button
                small
                variant="ghost"
                disabled={busy}
                aria-label={t.neverOf(hostOf(address))}
                onClick={() => setClosing(address)}
              >
                {t.never}
              </Button>
            ) : null}
            {services
              .filter((c) => c.url === address)
              .map((c) => (
                <Service key={c.name} store={store} connection={c} owner={owner} busy={busy} act={act} />
              ))}
          </li>
        ))}
      </ul>
      {rows.length ? <p className="app-hint">{owner ? t.warning : t.ownerDecides}</p> : null}
      {kept.length ? <Kept store={store} kept={kept} busy={busy} act={act} /> : null}
      <Confirm
        open={closing !== null}
        title={t.closeTitle(closing ? hostOf(closing) : '')}
        body={t.closeBody}
        confirm={t.close}
        onConfirm={() => {
          if (closing) void set(closing, false)
          setClosing(null)
        }}
        onClose={() => setClosing(null)}
      />
    </section>
  )
}
