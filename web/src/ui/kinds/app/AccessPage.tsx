import { AinaIcon, Button } from '@aina/ui'
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { useEffect, useRef, useState } from 'react'
import { reportFailure } from '../../../state/feedback'
import { text } from '../../../text'
import { iconOfKind } from '../../icons'
import { Confirm, CopyField } from '../../share/parts'
import { type AccessControl, type AccessLevel, accessLevels, type Exposed } from './access'
import { startOf } from './address'
import { VisitorSiteList } from './Sites'
import type { AppStore } from './store'

const t = text.app.access
const sites = text.app.sites

function ExposedIcon({ kind }: Pick<Exposed, 'kind'>) {
  if (kind === 'file' || kind === 'own')
    return <AinaIcon name={kind === 'file' ? 'folder-with-files' : 'folder-open'} />
  const Icon = iconOfKind(kind)
  return <Icon size={16} />
}

function ExposedList({ items, live }: { items: readonly Exposed[]; live: boolean }) {
  if (!live) return <p className="app-uses-none">{t.notLive}</p>
  return (
    <>
      {items.length ? (
        <>
          <p className="aina-label">{t.exposes}</p>
          <ul className="app-uses">
            {items.map((item) => (
              <li key={`${item.kind}${item.id}`}>
                <ExposedIcon kind={item.kind} />
                <span className="app-uses-name">{item.name}</span>
                <span className="muted">{t.kinds[item.kind]}</span>
                {item.added ? <span className="app-uses-added">{t.added}</span> : null}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="app-uses-none">{t.exposesNothing}</p>
      )}
      {items.some((item) => item.kind === 'own') ? null : <p className="app-uses-none">{t.ownLater}</p>}
    </>
  )
}

/** The 「開放」 page of the details, which only the owner opens. */
export function AccessPage({ control, store }: { control: AccessControl; store: AppStore }) {
  const { access } = control
  const { closesTo } = access
  const showsOwn = access.exposes.some((item) => (item.kind === 'own' || item.kind === 'file') && !item.added)
  const [opening, setOpening] = useState(false)
  /** The outside sites ticked for visitors, in the dialog that asks. A new one is not ticked by itself. */
  const [ticked, setTicked] = useState<readonly string[]>([])
  const askToOpen = () => {
    setTicked(access.visitorSites)
    setOpening(true)
  }
  const [replacing, setReplacing] = useState(false)
  /** What it goes to once the link is closed for good, while that is asked about. */
  const [closing, setClosing] = useState<Exclude<AccessLevel, 'link'> | null>(null)
  const [busy, setBusy] = useState(false)
  const levels = useRef<HTMLFieldSetElement>(null)
  const radio = (level: AccessLevel) => levels.current?.querySelector<HTMLInputElement>(`input[value="${level}"]`)
  // Asked for by the bar above the app, which names this choice.
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked once, as the page comes
  useEffect(() => {
    if (store.takeAim()) radio(access.level)?.focus()
  }, [])

  const act = async (work: () => Promise<void>) => {
    setBusy(true)
    try {
      await work()
    } catch (e) {
      reportFailure(e)
    }
    setBusy(false)
    setOpening(false)
    setReplacing(false)
    setClosing(null)
  }
  /** Showing things to people without an account is asked about first, and so is ending their link. */
  const choose = (level: AccessLevel) => {
    if (busy || level === access.level) return
    // The question gives the focus back to what still holds.
    if (level === 'link' || access.level === 'link') radio(access.level)?.focus()
    if (level === 'link') askToOpen()
    else if (access.level === 'link') setClosing(level)
    else void act(() => control.set(level))
  }

  return (
    <section aria-label={t.title}>
      {/* Not disabled while it saves: that would drop the focus. */}
      <fieldset ref={levels} className="app-levels" aria-busy={busy || undefined}>
        <legend className="visually-hidden">{t.title}</legend>
        {accessLevels.map((level) => (
          <label key={level}>
            <input
              type="radio"
              name="app-access"
              value={level}
              checked={access.level === level}
              onChange={() => choose(level)}
            />
            {t.levels[level]}
          </label>
        ))}
      </fieldset>
      {control.live ? null : <p className="app-version-meta">{text.app.notLive}</p>}
      {access.asksForMore ? (
        <div className="app-more-shown">
          {access.exposes.some((item) => item.added) ? (
            <>
              <p className="app-more-shown-title">{t.moreTitle}</p>
              <p>{t.moreBody}</p>
            </>
          ) : null}
          {access.newSites.length ? (
            <>
              <p className="app-more-shown-title">{sites.moreTitle}</p>
              <p>{sites.moreBody(access.newSites)}</p>
            </>
          ) : null}
          <div className="app-actions">
            <Button small disabled={busy} onClick={askToOpen}>
              {t.moreLook}
            </Button>
          </div>
        </div>
      ) : null}
      {access.level === 'link' ? (
        <div className="app-link">
          <p className="app-version-meta">{t.linkNote}</p>
          {control.live && !showsOwn ? <p className="app-version-meta">{t.ownHidden}</p> : null}
          {control.reaches.length ? (
            <>
              <p className="app-version-meta">
                {access.visitorSites.length ? sites.visitorsSome(access.visitorSites) : sites.visitorsNone}
              </p>
              <div className="app-actions">
                <Button small variant="ghost" disabled={busy} onClick={askToOpen}>
                  {sites.visitorsChange}
                </Button>
              </div>
            </>
          ) : null}
          {access.link ? <CopyField label={t.link} value={startOf(access.link)} copyLabel={text.app.copy} /> : null}
          {closesTo ? (
            <div className="app-actions">
              <Button small disabled={busy} onClick={() => setReplacing(true)}>
                {t.replace}
              </Button>
              <Button
                small
                variant="ghost"
                disabled={busy}
                aria-describedby="app-access-closes"
                onClick={() => setClosing(closesTo)}
              >
                {t.close}
              </Button>
              <p id="app-access-closes" className="app-version-meta">
                {t.closesTo[closesTo]}
              </p>
            </div>
          ) : null}
        </div>
      ) : null}

      <AlertDialog open={opening} onOpenChange={setOpening}>
        <AlertDialogBackdrop className="aina-backdrop" />
        <AlertDialogContent className="aina-dialog">
          <AlertDialogTitle className="aina-dialog-title">{t.openTitle}</AlertDialogTitle>
          <AlertDialogDescription className="aina-dialog-description">{t.openBody}</AlertDialogDescription>
          <ExposedList items={access.exposes} live={control.live} />
          <p className="app-version-meta">{t.openRisk}</p>
          {control.reaches.length ? (
            <VisitorSiteList
              sites={control.reaches}
              given={access.visitorSites}
              ticked={ticked}
              onTick={(site, on) => setTicked((now) => (on ? [...now, site] : now.filter((s) => s !== site)))}
            />
          ) : null}
          <div className="aina-inline" data-end="">
            <AlertDialogClose className="aina-button">{text.app.cancel}</AlertDialogClose>
            <Button
              variant="primary"
              disabled={busy}
              onClick={() =>
                void act(() =>
                  control.set('link', {
                    shown: control.reaches,
                    // One that was taken back while this was open is not on the list any more.
                    ticked: control.reaches.filter((site) => ticked.includes(site)),
                  }),
                )
              }
            >
              {t.open}
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
      <Confirm
        open={replacing}
        title={t.replaceTitle}
        body={t.replaceBody}
        confirm={t.replace}
        onConfirm={() => void act(() => control.replaceLink())}
        onClose={() => setReplacing(false)}
      />
      <Confirm
        open={closing !== null}
        title={t.closeTitle}
        body={t.closeBody}
        confirm={t.close}
        danger
        onConfirm={() => closing && void act(() => control.set(closing))}
        onClose={() => setClosing(null)}
      />
    </section>
  )
}
