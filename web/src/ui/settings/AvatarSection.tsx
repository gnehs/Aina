import '../../styles/avatar.css'
import { lazy, Suspense, useId, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { Me } from '../../domain'
import { notify, reportFailure } from '../../state/feedback'
import { workspace } from '../../state/workspace'
import { text } from '../../text'
import { base64Of, NotAPicture, openPicture, type Picture } from './picture'

const t = text.settings.avatar
const AvatarCrop = lazy(() => import('./AvatarCrop'))

/** The person's own picture: pick one and crop it, change it, or take it away. */
export function AvatarSection({ me }: { me: Me }) {
  const [picture, setPicture] = useState<Picture | null>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const id = useId()

  const during = async (work: () => Promise<void>) => {
    setBusy(true)
    try {
      await work()
    } catch (error) {
      if (error instanceof NotAPicture) notify(error.message, { type: 'error' })
      else reportFailure(error)
    } finally {
      setBusy(false)
    }
  }

  const pick = (file: File | undefined) => {
    if (file) void during(async () => setPicture(await openPicture(file)))
  }

  /** The server keeps nothing of a picture that was taken away, so this page holds it for as long as the notice stays. */
  const remove = (image: string) =>
    during(async () => {
      const res = await fetch(image)
      const kept = res.ok ? await base64Of(await res.blob()) : null
      workspace.setMe(await api.call('account.set_avatar', { image: null }))
      const undo = async () => {
        workspace.setMe(await api.call('account.set_avatar', { image: kept }))
      }
      notify(t.removed, {
        duration: 8000,
        ...(kept && { action: { label: t.undo, onAction: () => void during(undo) } }),
      })
    })

  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{t.title}</h2>
      <div className="avatar-row">
        {me.image ? (
          <img className="avatar-large" src={me.image} alt="" width={64} height={64} />
        ) : (
          <span className="avatar avatar-large" aria-hidden="true">
            {[...me.displayName][0]}
          </span>
        )}
        <div className="avatar-actions">
          <input
            ref={input}
            className="visually-hidden"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              pick(e.currentTarget.files?.[0])
              // The same file can be picked again.
              e.currentTarget.value = ''
            }}
          />
          <button type="button" className="button" disabled={busy} onClick={() => input.current?.click()}>
            {me.image ? t.change : t.choose}
          </button>
          {me.image ? (
            <button
              type="button"
              className="button ghost"
              disabled={busy}
              onClick={() => me.image && void remove(me.image)}
            >
              {t.remove}
            </button>
          ) : null}
          <p className="field-hint">{t.hint}</p>
        </div>
      </div>
      {picture ? (
        <Suspense>
          <AvatarCrop picture={picture} onClose={() => setPicture(null)} />
        </Suspense>
      ) : null}
    </section>
  )
}
