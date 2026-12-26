import './parts.css'
import { type ReactNode, useId } from 'react'

/** Something an agent cannot do before a person says so. Only where the person decides it, never as decoration. */
export function Ask({
  avatar,
  title,
  children,
  actions,
}: {
  avatar: ReactNode
  /** One sentence that says who wants what. */
  title: ReactNode
  /** The reason, in the agent's own words. */
  children?: ReactNode
  /** Two buttons: the one that lets it, and the one that looks first or says no. */
  actions: ReactNode
}) {
  const id = useId()
  return (
    <section className="ask" data-aina-on="agent" aria-labelledby={id}>
      {avatar}
      <div className="ask-words">
        <h3 id={id}>{title}</h3>
        {children ? <div>{children}</div> : null}
      </div>
      <div className="ask-actions">{actions}</div>
    </section>
  )
}
