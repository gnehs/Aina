import './base.css'
import './Layout.css'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { IconButton } from './Button'
import { Dialog } from './Dialog'
import { Close } from './glyphs'
import { pageLook } from './look'
import { text } from './text'
import type { AsideProps, DetailProps } from './types'

export function Aside({ children }: AsideProps) {
  return <div className="aina-aside">{children}</div>
}

/** Beside the rest where Layout.css has room for an Aside there. */
export function Detail(props: DetailProps) {
  // It stays what it was opened as: one drawn anew where a tablet is turned would lose what was typed in it.
  const [roomy] = useState(() => matchMedia('(min-width: 1000px)').matches)
  if (pageLook() !== 'poster' && roomy) return <Beside {...props} />
  const { onClose, shape, children, ...rest } = props
  return (
    <Dialog open onOpenChange={(open) => open || onClose()} {...rest}>
      {shape ? <div className="aina-receipt">{children}</div> : children}
    </Dialog>
  )
}

/** Escape in something that lies over the page is for that, not for what is beside it. */
const overlay = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'

function Beside({ title, description, onClose, shape, children }: DetailProps) {
  const id = useId()
  const box = useRef<HTMLElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // The one that ends a word half typed with an input method is not for this either.
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return
      if (e.target instanceof Element && e.target.closest(overlay)) return
      close.current()
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])
  // Closed from inside, the focus goes back to where it last was outside: what opened it, or the row looked at
  // after that. A layout effect still finds it in the page.
  useLayoutEffect(() => {
    const here = box.current
    let opener = document.activeElement
    const moved = (e: FocusEvent) => {
      if (e.target instanceof Element && !here?.contains(e.target) && !e.target.closest(overlay)) opener = e.target
    }
    addEventListener('focusin', moved)
    return () => {
      removeEventListener('focusin', moved)
      if (here?.contains(document.activeElement) && opener instanceof HTMLElement) opener.focus()
    }
  }, [])
  return (
    <section className="aina-detail aina-block" data-shape={shape} ref={box} aria-labelledby={id}>
      <header>
        <div>
          <h2 id={id}>{title}</h2>
          {description ? <p>{description}</p> : null}
        </div>
        <IconButton label={text.closeDialog} onClick={onClose}>
          <Close />
        </IconButton>
      </header>
      {shape ? <div className="aina-receipt">{children}</div> : children}
    </section>
  )
}
