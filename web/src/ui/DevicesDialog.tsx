import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import { useEffect, useState } from 'react'
import { api } from '../api/client'
import type { Login } from '../domain'
import { notify, reportFailure } from '../state/feedback'
import { text } from '../text'
import { absoluteTime, relativeTime } from './format'
import { setPanel, usePanel } from './overlays'

export default function DevicesDialog() {
  const open = usePanel('devices')
  const [logins, setLogins] = useState<Login[] | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    let live = true
    setLogins(null)
    api.call('account.list_logins', {}).then(
      (r) => live && setLogins(r.logins),
      (error: unknown) => {
        if (live) setLogins([])
        reportFailure(error)
      },
    )
    return () => {
      live = false
    }
  }, [open])

  const logoutOthers = async () => {
    setBusy(true)
    try {
      const { ended } = await api.call('account.logout_others', {})
      notify(text.account.loggedOutOthers(ended), { type: 'success' })
      setLogins((l) => l?.filter((x) => x.current) ?? null)
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => setPanel('devices', o)}>
      <DialogBackdrop className="dialog-backdrop" />
      <DialogContent className="dialog">
        <DialogTitle className="dialog-title">{text.account.devicesTitle}</DialogTitle>
        <DialogDescription className="dialog-description">{text.account.devicesDescription}</DialogDescription>
        {logins === null ? (
          <p className="muted">{text.account.loading}</p>
        ) : (
          <ul className="device-list">
            {logins.map((l) => (
              <li key={l.id} className="device" data-current={l.current ? '' : undefined}>
                <span className="device-name">
                  {l.device}
                  {l.current ? <span className="device-current">{text.account.current}</span> : null}
                </span>
                <span className="device-meta">
                  {l.ip ?? text.account.unknownIp} · {text.account.lastUsed(relativeTime(l.lastUsedAt))} ·{' '}
                  {text.account.since(absoluteTime(l.createdAt))}
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="dialog-actions">
          <DialogClose className="button" type="button">
            {text.account.close}
          </DialogClose>
          <button
            type="button"
            className="button danger"
            disabled={busy || !logins || logins.every((l) => l.current)}
            onClick={() => void logoutOthers()}
          >
            {text.account.logoutOthers}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
