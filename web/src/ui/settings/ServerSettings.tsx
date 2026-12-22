import { useEffect, useId, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { reportFailure } from '../../state/feedback'
import { text } from '../../text'
import { absoluteTime } from '../format'
import { OpenAddresses } from './OpenAddresses'
import { type Listing, Problems, type Setting, SettingsForm, useServerSettings } from './server-form'

const t = text.server

/** Loads the settings for a page. Which page a setting is on, the server says. */
function usePage(page: Setting['page']) {
  const [listing, setListing] = useServerSettings()
  return listing
    ? { listing, setListing, items: listing.settings.filter((i) => i.page === page) }
    : { listing, setListing, items: null }
}
const Loading = () => <p className="muted">{text.admin.loading}</p>

export function AddressSettings() {
  const { listing, setListing, items } = usePage('address')
  if (!items) return <Loading />
  return (
    <>
      <Problems listing={listing} />
      <AddressForm key={listing.here.address} listing={listing} items={items} onSaved={setListing} />
    </>
  )
}

/** A wrong proxy setting lets anyone claim any address, so what Aina makes of this visit is shown to compare. */
function AddressForm(props: { listing: Listing; items: readonly Setting[]; onSaved: (now: Listing) => void }) {
  const { listing, items, onSaved } = props
  const saved = items.find((i) => i.id === 'trusted_proxies')?.value
  const [preview, setPreview] = useState<Output<'admin.preview_proxies'> | null>(null)
  const see = async (value: string) => {
    // A value it does not take is said when it is saved.
    setPreview(value === saved ? null : await api.call('admin.preview_proxies', { value }).catch(() => null))
  }
  const { here } = listing
  return (
    <SettingsForm
      title={t.addressTitle}
      lead={t.addressLead}
      items={items}
      onSaved={(now) => {
        setPreview(null)
        onSaved(now)
      }}
      onLeave={(id, value) => {
        if (id === 'trusted_proxies') void see(value)
      }}
      below={{
        trusted_proxies: (
          <div className="notice-box" role="status">
            <p>{t.seenAs(here.known ? here.address : null)}</p>
            {preview ? (
              <p>
                <strong>{t.seenAsWith(preview.known ? preview.address : null)}</strong>
              </p>
            ) : null}
            <p>{t.seenAsWhy}</p>
          </div>
        ),
      }}
    />
  )
}

export function StorageSettings() {
  const { listing, setListing, items } = usePage('files')
  if (!items) return <Loading />
  return (
    <>
      <Problems listing={listing} />
      <SettingsForm title={t.storageTitle} items={items} onSaved={setListing} />
    </>
  )
}

export function BrowserSettings() {
  const { listing, setListing, items } = usePage('browser')
  return (
    <>
      <BrowserStatus listing={listing} />
      {items ? <SettingsForm title={t.browserLimits} items={items} onSaved={setListing} /> : <Loading />}
    </>
  )
}

export function TerminalSettings() {
  const { listing, setListing, items } = usePage('terminal')
  return (
    <>
      <TerminalStatus listing={listing} />
      {items ? <SettingsForm title={t.terminalLimits} items={items} onSaved={setListing} /> : <Loading />}
    </>
  )
}

export function NetworkSettings() {
  const { listing, setListing, items } = usePage('network')
  return (
    <>
      {listing ? <Problems listing={listing} /> : null}
      <OpenAddresses />
      {items ? <SettingsForm title={t.networkTitle} items={items} onSaved={setListing} /> : <Loading />}
    </>
  )
}

export function OtherSettings() {
  const [listing] = useServerSettings()
  return (
    <>
      <ChangesSection />
      {listing ? <StartupSection startup={listing.startup} /> : <Loading />}
    </>
  )
}

/** Whether the agents' browser can run here, and what draws its pages. Asked again after a change. */
function BrowserStatus({ listing }: { listing: Listing | null }) {
  const id = useId()
  const [status, setStatus] = useState<Output<'admin.browser'> | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a saved setting may have changed it
  useEffect(() => {
    api.call('admin.browser', {}).then(setStatus, reportFailure)
  }, [listing])
  const words = text.browser.admin
  const graphics = status?.graphics
  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{words.title}</h2>
      <p className="lead">{words.lead}</p>
      {listing ? <Problems listing={listing} /> : null}
      {status === null ? (
        <Loading />
      ) : status.ready ? (
        <>
          <p>
            {words.ready}，{words.running(status.running)}。
          </p>
          {graphics ? (
            <p>
              {words.drawing}：{words.drawingBy[graphics.using]}
              {graphics.device ? words.device(graphics.device) : ''}。{words.note[graphics.note]}
            </p>
          ) : null}
          <p className="field-hint">{words.screenNote}</p>
        </>
      ) : (
        <p>{status.problem}</p>
      )}
    </section>
  )
}

/** Whether agents can run commands here. Asked again after a change. */
function TerminalStatus({ listing }: { listing: Listing | null }) {
  const id = useId()
  const [status, setStatus] = useState<Output<'admin.terminal'> | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a saved setting may have changed it
  useEffect(() => {
    api.call('admin.terminal', {}).then(setStatus, reportFailure)
  }, [listing])
  const words = text.terminal.admin
  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{words.title}</h2>
      <p className="lead">{words.lead}</p>
      {listing ? <Problems listing={listing} /> : null}
      {status === null ? (
        <Loading />
      ) : status.problem ? (
        <>
          <p>{status.problem}</p>
          {status.detail ? <p className="field-hint">{status.detail}</p> : null}
        </>
      ) : (
        <>
          <p>
            {words.ready}，{words.running(status.running)}。
          </p>
          {status.kind === 'macos' ? <p className="field-hint">{text.terminal.macNote}</p> : null}
        </>
      )}
    </section>
  )
}

/** Who changed what on this server. A secret's content is never in it. */
function ChangesSection() {
  const id = useId()
  const [changes, setChanges] = useState<Output<'admin.setting_changes'>['changes'] | null>(null)
  useEffect(() => {
    api.call('admin.setting_changes', {}).then((r) => setChanges(r.changes), reportFailure)
  }, [])
  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{t.changesTitle}</h2>
      <p className="lead">{t.changesLead}</p>
      {changes === null ? (
        <Loading />
      ) : changes.length === 0 ? (
        <p className="muted">{t.changesEmpty}</p>
      ) : (
        <ul className="item-list" aria-label={t.changesTitle}>
          {changes.map((c) => (
            <li key={c.id} className="item">
              <span className="item-main">
                <span className="item-title">{c.label}</span>
                <span>{c.what}</span>
                <span className="item-meta">{t.changeBy(c.by, absoluteTime(c.at))}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function StartupSection({ startup }: { startup: Listing['startup'] }) {
  const id = useId()
  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{t.startupTitle}</h2>
      <p className="lead">{t.startupLead}</p>
      <ul className="item-list" aria-labelledby={`${id}-title`}>
        {startup.map((s) => (
          <li key={s.id} className="item">
            <span className="item-main">
              <span className="item-title">{s.label}</span>
              {s.values.map((v) => (
                <span key={v.name} className="setting-startup">
                  {v.name} = {v.value}
                </span>
              ))}
              <span className="item-meta">{s.why}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
