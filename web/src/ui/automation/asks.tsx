/**
 * What a project's automations ask its owner: to start the stopped ones again, or to let them send to a site.
 * On the automation page and on the page of notifications.
 */
import { Button } from '@aina/ui'
import '../../styles/auth.css'
import '../../styles/automation.css'
import { useState } from 'react'
import { api } from '../../api/client'
import type { ProjectId } from '../../domain'
import { text } from '../../text'
import type { Act } from './AutomationPage'

const t = text.automation

type Stopped = { readonly id: string; readonly name: string; readonly paused: string | null }

export function StoppedAsk(p: { projectId: ProjectId; stopped: readonly Stopped[]; act: Act; busy: boolean }) {
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set())
  const chosen = p.stopped.filter((v) => !left.has(v.id))
  return (
    <form
      className="aina-notice automation-ask"
      data-tone="neutral"
      onSubmit={(e) => {
        e.preventDefault()
        void p.act(
          () =>
            api.call('automation.set_paused', {
              projectId: p.projectId,
              triggerIds: chosen.map((v) => v.id),
              paused: false,
            }),
          t.reopened(chosen.length),
        )
      }}
    >
      <fieldset className="check-group">
        <legend>{p.stopped.some((v) => v.paused === 'rewound') ? t.afterRewind : t.afterArchive}</legend>
        {p.stopped.map((v) => (
          <label key={v.id} className="check-row compact">
            <input
              type="checkbox"
              checked={!left.has(v.id)}
              onChange={(e) => {
                const next = new Set(left)
                if (e.currentTarget.checked) next.delete(v.id)
                else next.add(v.id)
                setLeft(next)
              }}
            />
            <span>{v.name}</span>
          </label>
        ))}
      </fieldset>
      <Button type="submit" small disabled={p.busy || chosen.length === 0}>
        {t.reopen(chosen.length)}
      </Button>
    </form>
  )
}

export function SiteAsk(p: { projectId: ProjectId; site: string; names: readonly string[]; act: Act; busy: boolean }) {
  return (
    <div className="aina-notice" data-tone="neutral">
      <p>{t.askSite(p.site, [...p.names])}</p>
      <Button
        small
        disabled={p.busy}
        aria-label={t.allowSiteOf(p.site)}
        onClick={() =>
          void p.act(
            () => api.call('automation.set_site', { projectId: p.projectId, site: p.site, allowed: true }),
            t.siteAllowed(p.site),
          )
        }
      >
        {t.allow}
      </Button>
    </div>
  )
}
