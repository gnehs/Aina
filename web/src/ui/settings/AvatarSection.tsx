import { Button } from '@aina/ui'
import '../../styles/avatar.css'
import { type ComponentProps, useId, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { Me } from '../../domain'
import { notify, reportFailure } from '../../state/feedback'
import { workspace } from '../../state/workspace'
import { text } from '../../text'
import { chunk } from '../OnDemand'
import { OnOpen } from '../OnOpen'
import { faceOf, PersonAvatar } from '../parts'
import type AvatarCrop from './AvatarCrop'
import { base64Of, NotAPicture, openPicture, type Picture } from './picture'

const t = text.settings.avatar
const avatarCrop = chunk<ComponentProps<typeof AvatarCrop>>(() => import('./AvatarCrop'))

/** The person's own picture: pick one and crop it, change it, or take it away. */
export function AvatarRow({ me }: { me: Me }) {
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

  const onClose = () => setPicture(null)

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
    <div className="setting-row avatar-row">
      <PersonAvatar person={faceOf(me)} size={64} beside />
      <div className="setting-words">
        <span id={id}>{t.title}</span>
        <p>{t.hint}</p>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset brings a look of its own */}
      <div className="setting-actions" role="group" aria-labelledby={id}>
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
        {me.image ? (
          <Button variant="ghost" disabled={busy} onClick={() => me.image && void remove(me.image)}>
            {t.remove}
          </Button>
        ) : null}
        <Button disabled={busy} onClick={() => input.current?.click()}>
          {me.image ? t.change : t.choose}
        </Button>
      </div>
      {picture ? <OnOpen of={avatarCrop} open props={{ picture, onClose }} onClose={onClose} /> : null}
    </div>
  )
}
