import { Button } from '@aina/ui'
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { File, FolderOpen } from 'lucide-react'
import { useState } from 'react'
import { reportFailure } from '../../../state/feedback'
import { text } from '../../../text'
import { iconOfKind } from '../../icons'
import { Confirm, CopyField } from '../../share/parts'
import { type AccessControl, type AccessLevel, accessLevels, type Exposed } from './access'

const t = text.app.access

const iconOf = ({ kind }: Exposed) => (kind === 'file' ? File : kind === 'own' ? FolderOpen : iconOfKind(kind))

function ExposedList({ items, live }: { items: readonly Exposed[]; live: boolean }) {
  if (!live) return <p className="app-uses-none">{t.notLive}</p>
  return (
    <>
      {items.length ? (
        <>
          <p className="aina-label">{t.exposes}</p>
          <ul className="app-uses">
            {items.map((item) => {
              const Icon = iconOf(item)
              return (
                <li key={`${item.kind}${item.id}`}>
                  <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
                  <span className="app-uses-name">{item.name}</span>
                  <span className="muted">{t.kinds[item.kind]}</span>
                  {item.added ? <span className="app-uses-added">{t.added}</span> : null}
                </li>
              )
            })}
          </ul>
        </>
      ) : (
        <p className="app-uses-none">{t.exposesNothing}</p>
      )}
      {items.some((item) => item.kind === 'own') ? null : <p className="app-uses-none">{t.ownLater}</p>}
    </>
  )
}

/** The 「開放」 setting. Only an owner changes it; everyone else reads how it stands. */
export function AccessSection({ control, owner }: { control: AccessControl; owner: boolean }) {
  const { access } = control
  const { closesTo } = access
  const showsOwn = access.exposes.some((item) => (item.kind === 'own' || item.kind === 'file') && !item.added)
  const [opening, setOpening] = useState(false)
  const [replacing, setReplacing] = useState(false)
  /** What it goes to once the link is closed for good, while that is asked about. */
  const [closing, setClosing] = useState<Exclude<AccessLevel, 'link'> | null>(null)
  const [busy, setBusy] = useState(false)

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
    if (level === 'link') setOpening(true)
    else if (access.level === 'link') setClosing(level)
    else void act(() => control.set(level))
  }

  return (
    <section aria-labelledby="app-access">
      <h3 id="app-access" className="block-title">
        {t.title}
      </h3>
      {owner ? (
        <div className="app-access" role="radiogroup" aria-labelledby="app-access">
          {accessLevels.map((level) => (
            <label key={level}>
              <input
                type="radio"
                name="app-access"
                checked={access.level === level}
                disabled={busy}
                onChange={() => choose(level)}
              />
              {t.levels[level]}
            </label>
          ))}
        </div>
      ) : (
        <p>{t.levels[access.level]}</p>
      )}
      {access.asksForMore ? (
        <div className="app-request">
          <p className="app-request-title">{t.moreTitle}</p>
          <p>{t.moreBody}</p>
          <div className="app-actions">
            <Button small disabled={busy} onClick={() => setOpening(true)}>
              {t.moreLook}
            </Button>
          </div>
        </div>
      ) : null}
      {access.level === 'link' ? (
        <div className="app-link">
          <p className="app-version-meta">{t.linkNote}</p>
          {owner && control.live && !showsOwn ? <p className="app-version-meta">{t.ownHidden}</p> : null}
          {access.link ? <CopyField label={t.link} value={access.link} copyLabel={text.app.copy} /> : null}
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
          <div className="aina-inline" data-end="">
            <AlertDialogClose className="aina-button">{text.app.cancel}</AlertDialogClose>
            <Button variant="primary" disabled={busy} onClick={() => void act(() => control.set('link'))}>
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
