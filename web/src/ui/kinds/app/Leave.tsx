/**
 * The question before an app takes the person out of Aina (docs/decisions/26). The app only sends an
 * address; this page reads it, shows where it goes, and the person's own press opens it.
 */
import { Button, ButtonLink } from '@aina/ui'
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { type MouseEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { text } from '../../../text'
import { linkDelayMs, linkGate, type OutsideLink } from './address'

const t = text.app.leave

type Asked = { readonly link: OutsideLink; readonly number: number; readonly open: boolean }

/**
 * `own`: every host name Aina is at. `ask` takes what an app sent, and whether the person has just pressed
 * something in it; `dialog` goes anywhere on the page.
 */
export function useLeave(own: readonly string[]) {
  const names = own.join(' ')
  const gate = useMemo(() => linkGate([...names.split(' '), location.hostname]), [names])
  const [asked, setAsked] = useState<Asked | null>(null)
  const ask = useCallback(
    (raw: unknown, pressed: boolean) => {
      const link = gate.ask(raw, pressed, Date.now())
      if (typeof link === 'string') return console.warn(t.refused[link])
      setAsked((last) => ({ link, number: (last?.number ?? 0) + 1, open: true }))
    },
    [gate],
  )
  const answer = (went: boolean) => {
    if (!asked?.open) return
    gate.answer(went, Date.now())
    setAsked({ ...asked, open: false })
  }
  return { ask, dialog: asked ? <Leave key={asked.number} {...asked} onAnswer={answer} /> : null }
}

function Leave({ link, open, onAnswer }: Asked & { onAnswer: (went: boolean) => void }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), linkDelayMs)
    return () => clearTimeout(timer)
  }, [])
  const go = (e: MouseEvent) => {
    if (e.button === 2) return
    if (!ready) return e.preventDefault()
    // After the browser has followed the link.
    setTimeout(() => onAnswer(true))
  }
  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && onAnswer(false)}>
      <AlertDialogBackdrop className="aina-backdrop" />
      <AlertDialogContent className="aina-dialog">
        <AlertDialogTitle className="aina-dialog-title">{t.title}</AlertDialogTitle>
        <AlertDialogDescription className="aina-dialog-description">
          {t.to} <strong className="app-leave-host">{link.host}</strong>
        </AlertDialogDescription>
        <div className="aina-dialog-body app-leave">
          {/(^|\.)xn--/.test(link.host) ? <p className="app-leave-foreign">{t.foreign}</p> : null}
          <p className="aina-label">{t.address}</p>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long address scrolls, by keyboard too */}
          <p className="app-leave-url" tabIndex={0}>
            {link.url}
          </p>
          <p className="app-hint">{t.note}</p>
          <div className="aina-inline" data-end="">
            <AlertDialogClose render={<Button autoFocus />}>{t.cancel}</AlertDialogClose>
            <ButtonLink
              // The colour of what can be pressed only once it can.
              variant={ready ? 'primary' : 'default'}
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-disabled={ready ? undefined : true}
              onClick={go}
              onAuxClick={go}
            >
              {t.open}
            </ButtonLink>
          </div>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}
