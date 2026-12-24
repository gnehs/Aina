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
import { type MouseEvent, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { notify } from '../../../state/feedback'
import { text } from '../../../text'
import { linkDelay, linkGate, type OutsideLink } from './address'

const t = text.app.leave

type Asked = { readonly link: OutsideLink; readonly number: number; readonly open: boolean }

/**
 * `own`: every host name Aina is at. `ask` takes what the app in `frame` sent; `dialog` goes anywhere on the page.
 */
export function useLeave(own: readonly string[], frame: RefObject<HTMLIFrameElement | null>) {
  const names = own.join(' ')
  const gate = useMemo(() => linkGate([...names.split(' '), location.hostname]), [names])
  const [asked, setAsked] = useState<Asked | null>(null)
  const ask = useCallback(
    (raw: unknown) => {
      // Just pressed something, and in this frame: a press beside the app does not let it ask. No browser old
      // enough not to know is let through.
      const pressed = navigator.userActivation?.isActive && document.activeElement === frame.current
      const link = gate.ask(raw, pressed ?? false, Date.now())
      if (typeof link !== 'string') return setAsked((last) => ({ link, number: (last?.number ?? 0) + 1, open: true }))
      console.warn(t.refused[link])
      const wait = link === 'quiet' ? gate.wait(Date.now()) : 0
      if (wait) notify(t.again, { id: 'app-leave', duration: wait })
    },
    [gate, frame],
  )
  const answer = () => {
    if (!asked?.open) return
    gate.answer(Date.now())
    setAsked({ ...asked, open: false })
  }
  return { ask, dialog: asked ? <Leave key={asked.number} {...asked} frame={frame} onAnswer={answer} /> : null }
}

type LeaveProps = Asked & { frame: RefObject<HTMLIFrameElement | null>; onAnswer: () => void }

function Leave({ link, open, frame, onAnswer }: LeaveProps) {
  const delay = useRef<ReturnType<typeof linkDelay>>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    delay.current = linkDelay(setReady)
    return delay.current.stop
  }, [])
  const go = (e: MouseEvent) => {
    if (e.button === 2) return
    if (!delay.current?.press()) return e.preventDefault()
    // After the browser has followed the link.
    setTimeout(onAnswer)
  }
  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && onAnswer()}>
      <AlertDialogBackdrop className="aina-backdrop" />
      <AlertDialogContent className="aina-dialog" finalFocus={() => frame.current}>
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
              onPointerDown={() => delay.current?.press()}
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
