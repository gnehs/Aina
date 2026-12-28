import './base.css'
import './Layout.css'
import { useEffect, useId, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { IconButton } from './Button'
import { Dialog } from './Dialog'
import { Close } from './glyphs'
import { pageLook } from './look'
import { text } from './text'
import type { AsideProps, DetailProps } from './types'

export function Aside({ children }: AsideProps) {
  return <div className="aina-aside">{children}</div>
}

/** Where a page with an Aside puts it beside the rest (Layout.css). */
const wide = () => matchMedia('(min-width: 1000px)')
const watch = (on: () => void) => {
  const media = wide()
  media.addEventListener('change', on)
  return () => media.removeEventListener('change', on)
}

export function Detail(props: DetailProps) {
  const roomy = useSyncExternalStore(watch, () => wide().matches)
  const look = pageLook()
  if (look && look !== 'poster' && roomy) return <Beside {...props} />
  const { onClose, ...rest } = props
  return <Dialog open onOpenChange={(open) => open || onClose()} {...rest} />
}

/** Escape in something that lies over the page is for that, not for what is beside it. */
const overlay = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'

function Beside({ title, description, onClose, children }: DetailProps) {
  const id = useId()
  const box = useRef<HTMLElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if (e.target instanceof Element && e.target.closest(overlay)) return
      close.current()
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])
  // Closed from inside, the focus goes back to what opened it. A layout effect still finds it in the page.
  useLayoutEffect(() => {
    const [opener, here] = [document.activeElement, box.current]
    return () => {
      if (here?.contains(document.activeElement) && opener instanceof HTMLElement) opener.focus()
    }
  }, [])
  return (
    <section className="aina-detail" ref={box} aria-labelledby={id}>
      <header>
        <div>
          <h2 id={id}>{title}</h2>
          {description ? <p>{description}</p> : null}
        </div>
        <IconButton label={text.closeDialog} onClick={onClose}>
          <Close />
        </IconButton>
      </header>
      {children}
    </section>
  )
}
