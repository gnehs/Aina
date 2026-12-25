/** A page of the details: every address the APP asks to reach, the owner's switch for each, and its keys. */
import { Button } from '@aina/ui'
import { useState } from 'react'
import { api } from '../../../api/client'
import { reportFailure } from '../../../state/feedback'
import { text } from '../../../text'
import { SwitchRow } from '../../parts'
import { Confirm } from '../../share/parts'
import { type Act, Kept, Service } from './Connections'
import { hostOf } from './connections-need'
import { Address } from './Moved'
import { reachOfApp } from './reach'
import { type AppStore, useAppState } from './store'

const t = text.app.reach

export function ReachPage({ store, owner }: { store: AppStore; owner: boolean }) {
  const { app, preview, connections } = useAppState(store)
  const [closing, setClosing] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!app) return null
  const { rows, services, kept } = reachOfApp(app, preview, connections)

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
    <>
      <section aria-label={t.title}>
        {/* Above the switches, so that what one does is read before it is pressed. */}
        {rows.length ? <p className="app-hint">{owner ? t.warning : t.ownerDecides}</p> : null}
        <ul className="app-reach">
          {rows.map(({ address, reach }) => {
            const there = services.filter((c) => c.url === address)
            // One service: what it does there is said with the state. More: each says its own, by name.
            const [only, ...more] = there
            const state =
              only && !more.length
                ? text.app.meta(t.state[reach], only.write ? text.app.connect.writes : text.app.connect.reads)
                : t.state[reach]
            return (
              <li key={address} data-address={address} data-reach={reach}>
                {owner ? (
                  <SwitchRow
                    title={<Address url={address} />}
                    hint={state}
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
                    <p className="app-version-meta">{state}</p>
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
                {there.map((c) => (
                  <Service
                    key={c.name}
                    store={store}
                    connection={c}
                    shared={more.length > 0}
                    owner={owner}
                    busy={busy}
                    act={act}
                  />
                ))}
              </li>
            )
          })}
        </ul>
        {kept.length ? <Kept store={store} kept={kept} busy={busy} act={act} /> : null}
      </section>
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
    </>
  )
}
