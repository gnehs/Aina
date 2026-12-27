import { Button, ButtonLink, ConfirmDialog, List, ListItem, Notice } from '@aina/ui'
import type { Language } from '@aina/ui/language'
import { type ReactNode, useCallback, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { language } from '../../language'
import { reportFailure } from '../../state/feedback'
import { text } from '../../text'
import { absoluteTime, fileSize } from '../format'
import { SettingRow } from '../parts'
import { OpenAddresses } from './OpenAddresses'
import { Reading, Section, useReading } from './parts'
import { type Listing, Problems, type Setting, SettingsForm, useServerSettings } from './server-form'

const t = text.server
/** Whole, so that languages/links.ts sees where they go. */
const backendGuide: Readonly<Record<Language, string>> = {
  en: 'https://github.com/gnehs/Aina/blob/main/docs/guide/terminal.md#app-backends',
  'zh-TW': 'https://github.com/gnehs/Aina/blob/main/docs/guide/zh-TW/terminal.md#app-的後端',
  ja: 'https://github.com/gnehs/Aina/blob/main/docs/guide/ja/terminal.md#アプリのバックエンド',
  'zh-CN': 'https://github.com/gnehs/Aina/blob/main/docs/guide/zh-CN/terminal.md#app-的后端',
}

/** Loads the settings for a page. Which page a setting is on, the server says. */
function usePage(page: Setting['page']) {
  const { listing, ...rest } = useServerSettings()
  return listing
    ? { ...rest, listing, items: listing.settings.filter((i) => i.page === page) }
    : { ...rest, listing, items: null }
}

export function GeneralSettings() {
  const { listing, setListing, items, reading } = usePage('general')
  if (!items) return <Reading of={reading} />
  return (
    <>
      {listing ? <Problems listing={listing} /> : null}
      <SettingsForm title={t.generalTitle} items={items} onSaved={setListing} />
    </>
  )
}

export function AddressSettings() {
  const { listing, setListing, items, reading } = usePage('address')
  if (!items) return <Reading of={reading} />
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
      alone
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
          <Notice
            title={
              preview
                ? t.seenAsWith(preview.known ? preview.address : null)
                : t.seenAs(here.known ? here.address : null)
            }
          >
            {t.seenAsWhy}
          </Notice>
        ),
      }}
    />
  )
}

export function StorageSettings() {
  const { listing, setListing, items, reading } = usePage('files')
  if (!items) return <Reading of={reading} />
  return (
    <>
      <Problems listing={listing} />
      <SettingsForm title={t.storageTitle} alone items={items} onSaved={setListing} />
      <MapCache />
    </>
  )
}

/** How much the built-in maps of all projects take, and throwing them away. */
function MapCache() {
  const [cache, setCache] = useState<Output<'admin.map_cache'> | null>(null)
  const read = useCallback(async () => setCache(await api.call('admin.map_cache', {})), [])
  const reading = useReading(read)
  const [asking, setAsking] = useState(false)
  if (!cache) return <Reading of={reading} />
  const clear = () =>
    api.call('admin.clear_map_cache', {}).then((now) => {
      setCache(now)
      setAsking(false)
    }, reportFailure)
  return (
    <Section label={t.maps.title}>
      <SettingRow title={t.maps.title} hint={t.maps.used(fileSize(cache.bytes), cache.maps)}>
        {() => (
          <Button small disabled={cache.maps === 0} onClick={() => setAsking(true)}>
            {t.maps.clear}
          </Button>
        )}
      </SettingRow>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t.maps.confirmTitle}
        description={t.maps.confirmWhy}
        confirm={t.maps.clear}
        onConfirm={() => void clear()}
      />
    </Section>
  )
}

export function BrowserSettings() {
  const { listing, setListing, items, reading } = usePage('browser')
  return (
    <>
      <BrowserStatus listing={listing} />
      {items ? (
        <SettingsForm title={t.browserLimits} alone items={items} onSaved={setListing} />
      ) : (
        <Reading of={reading} />
      )}
    </>
  )
}

const ofBackend = (i: Setting) => i.id.startsWith('backend.')

export function TerminalSettings() {
  const { listing, setListing, items, reading } = usePage('terminal')
  return (
    <>
      <TerminalStatus listing={listing} />
      {items ? (
        <>
          <SettingsForm
            title={t.terminalLimits}
            alone
            items={items.filter((i) => !ofBackend(i))}
            onSaved={setListing}
          />
          <BackendStatus listing={listing} />
          <SettingsForm title={t.backend.limits} alone items={items.filter(ofBackend)} onSaved={setListing} />
        </>
      ) : (
        <Reading of={reading} />
      )}
    </>
  )
}

export function NetworkSettings() {
  const { listing, setListing, items, reading } = usePage('network')
  return (
    <>
      {listing ? <Problems listing={listing} /> : null}
      <OpenAddresses />
      {items ? <SettingsForm title={t.networkTitle} items={items} onSaved={setListing} /> : <Reading of={reading} />}
    </>
  )
}

export function OtherSettings() {
  const { listing, reading } = useServerSettings()
  return (
    <>
      <ChangesSection />
      {listing ? <StartupSection startup={listing.startup} /> : <Reading of={reading} />}
    </>
  )
}

/** Whether the agents' browser can run here, and what draws its pages. Asked again after a change. */
function BrowserStatus({ listing }: { listing: Listing | null }) {
  const [status, setStatus] = useState<Output<'admin.browser'> | null>(null)
  const reading = useReading(
    // biome-ignore lint/correctness/useExhaustiveDependencies: a saved setting may have changed it
    useCallback(async () => setStatus(await api.call('admin.browser', {})), [listing]),
  )
  const words = text.browser.admin
  const graphics = status?.graphics
  return (
    <Section lead={words.lead} label={words.title}>
      {listing ? <Problems listing={listing} /> : null}
      {status === null ? (
        <Reading of={reading} />
      ) : status.ready ? (
        <Status words={words.ready(status.running)}>{graphics ? <p>{words.drawing(graphics)}</p> : null}</Status>
      ) : (
        <Notice tone="warning">{status.problem}</Notice>
      )}
    </Section>
  )
}

/** That a program works, and what it is doing. */
function Status({ words, children }: { words: string; children?: ReactNode }) {
  return (
    <div className="settings-status">
      <p>{words}</p>
      {children}
    </div>
  )
}

/** Whether agents can run commands here. Asked again after a change. */
function TerminalStatus({ listing }: { listing: Listing | null }) {
  const [status, setStatus] = useState<Output<'admin.terminal'> | null>(null)
  const reading = useReading(
    // biome-ignore lint/correctness/useExhaustiveDependencies: a saved setting may have changed it
    useCallback(async () => setStatus(await api.call('admin.terminal', {})), [listing]),
  )
  const words = text.terminal.admin
  return (
    <Section lead={words.lead} label={words.title}>
      {listing ? <Problems listing={listing} /> : null}
      {status === null ? (
        <Reading of={reading} />
      ) : status.problem ? (
        <Notice tone="warning" title={status.problem}>
          {status.detail}
        </Notice>
      ) : (
        <Status words={words.ready(status.running)}>
          {status.kind === 'macos' ? <p>{text.terminal.macNote}</p> : null}
        </Status>
      )}
    </Section>
  )
}

/** Whether the server side of apps runs here, and why not. Asked again after a change. */
function BackendStatus({ listing }: { listing: Listing | null }) {
  const [status, setStatus] = useState<Output<'admin.backend'> | null>(null)
  const reading = useReading(
    // biome-ignore lint/correctness/useExhaustiveDependencies: a saved setting may have changed it
    useCallback(async () => setStatus(await api.call('admin.backend', {})), [listing]),
  )
  const words = t.backend
  const off = listing?.settings.find((i) => i.id === 'backend.on')?.value === 'off'
  return (
    <Section title={words.title} lead={words.lead}>
      {status === null ? (
        <Reading of={reading} />
      ) : off ? (
        <Notice>{words.off}</Notice>
      ) : status.problem ? (
        <Notice
          tone="warning"
          action={
            <ButtonLink
              small
              href={backendGuide[language]}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${words.guide}${text.app.newTab}`}
            >
              {words.guide}
            </ButtonLink>
          }
        >
          {status.problem}
        </Notice>
      ) : (
        <Status words={words.ready} />
      )}
    </Section>
  )
}

/** Who changed what on this server. A secret's content is never in it. */
function ChangesSection() {
  const [changes, setChanges] = useState<Output<'admin.setting_changes'>['changes'] | null>(null)
  const reading = useReading(
    useCallback(async () => setChanges((await api.call('admin.setting_changes', {})).changes), []),
  )
  return (
    <Section title={t.changesTitle} lead={t.changesLead}>
      {changes === null ? (
        <Reading of={reading} />
      ) : changes.length === 0 ? (
        <p className="settings-none">{t.changesEmpty}</p>
      ) : (
        <List label={t.changesTitle}>
          {changes.map((c) => (
            <ListItem
              key={c.id}
              title={
                <>
                  {c.label} <span className="setting-what">{c.what}</span>
                </>
              }
              meta={t.changeBy(c.by, absoluteTime(c.at))}
            />
          ))}
        </List>
      )}
    </Section>
  )
}

function StartupSection({ startup }: { startup: Listing['startup'] }) {
  return (
    <Section title={t.startupTitle} lead={t.startupLead}>
      <List label={t.startupTitle}>
        {startup.map((s) => (
          <ListItem
            key={s.id}
            title={s.label}
            meta={
              <>
                {s.why}
                {s.values.map((v) => (
                  <code key={v.name} className="setting-startup">
                    {v.name} = {v.value}
                  </code>
                ))}
              </>
            }
          />
        ))}
      </List>
    </Section>
  )
}
