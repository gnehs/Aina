import { Button } from '@aina/ui'
import '../../styles/automation.css'
import { type FormEvent, useId, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { notify, reportFailure } from '../../state/feedback'
import { text } from '../../text'
import { WakeAsk, whenOf } from '../automation/AutomationPage'

export type Wakes = Output<'agents.wakes'>
const t = text.agents.wake

/** Where one agent is woken, and what may wake it. */
export function AgentWake({
  agent,
  name,
  wakes,
  reload,
}: {
  agent: { readonly id: Wakes['agents'][number]['id'] }
  name: string
  wakes: Wakes
  reload: () => Promise<void>
}) {
  const id = useId()
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const own = wakes.agents.find((a) => a.id === agent.id)
  const triggers = wakes.triggers.filter((v) => v.action.kind === 'wake' && v.action.agentId === agent.id)

  const act = async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true)
    try {
      await work()
      if (done) notify(done, { type: 'success' })
      await reload()
      return true
    } catch (error) {
      reportFailure(error)
      return false
    } finally {
      setBusy(false)
    }
  }
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const token = String(form.get('token') ?? '').trim()
    const url = String(form.get('url') ?? '').trim()
    const input = { agentId: agent.id, url, ...(token ? { token } : {}) }
    if (await act(() => api.call('agents.set_wake', input), t.saved)) setEditing(false)
  }

  return (
    <div className="agent-block">
      <h3 className="aina-label">{t.title}</h3>
      <p className="aina-hint">{t.hint}</p>
      {triggers
        .filter((v) => v.consent === null)
        .map((v) => (
          <WakeAsk key={v.id} trigger={v} act={act} busy={busy} from={v.project.name} />
        ))}
      {editing ? (
        <form className="token-form" onSubmit={(e) => void save(e)} autoComplete="off">
          <div className="aina-field">
            <label className="aina-label" htmlFor={`${id}-url`}>
              {t.url}
            </label>
            <input
              className="aina-input"
              id={`${id}-url`}
              name="url"
              type="url"
              required
              maxLength={2_000}
              autoComplete="off"
              // biome-ignore lint/a11y/noAutofocus: the person just asked for this form
              autoFocus
              defaultValue={own?.url ?? ''}
              placeholder="https://"
            />
          </div>
          <div className="aina-field">
            <label className="aina-label" htmlFor={`${id}-token`}>
              {t.token}
            </label>
            <input
              className="aina-input mono"
              id={`${id}-token`}
              name="token"
              type="password"
              minLength={8}
              maxLength={2_000}
              autoComplete="new-password"
              placeholder={own?.hasToken && own.readable ? t.tokenKept : undefined}
              aria-describedby={`${id}-token-hint`}
            />
            <small className="aina-hint" id={`${id}-token-hint`}>
              {t.tokenHint}
            </small>
          </div>
          <div className="form-actions">
            <Button type="submit" variant="primary" disabled={busy}>
              {text.agents.save}
            </Button>
            <Button onClick={() => setEditing(false)}>{text.agents.cancel}</Button>
          </div>
        </form>
      ) : (
        <div className="item">
          <span className="item-main">
            <span className={own?.url ? 'item-title' : 'muted'}>{own?.url ?? t.none}</span>
            {own && !own.readable ? <span className="item-meta automation-problem">{t.unreadable}</span> : null}
          </span>
          <span className="item-actions">
            <Button small aria-label={t.editOf(name)} onClick={() => setEditing(true)}>
              {own?.url ? t.edit : t.set}
            </Button>
            {own?.url ? (
              <Button
                small
                disabled={busy}
                aria-label={t.clearOf(name)}
                onClick={() => void act(() => api.call('agents.set_wake', { agentId: agent.id, url: null }), t.cleared)}
              >
                {t.clear}
              </Button>
            ) : null}
          </span>
        </div>
      )}
      {triggers.some((v) => v.consent !== null) ? (
        <ul className="item-list" aria-label={t.whoOf(name)}>
          {triggers
            .filter((v) => v.consent !== null)
            .map((v) => (
              <li key={v.id}>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={v.consent === 'granted'}
                    disabled={busy}
                    onChange={(e) => {
                      const allowed = e.currentTarget.checked
                      void act(
                        () => api.call('agents.allow_wake', { triggerId: v.id, allowed }),
                        allowed ? text.automation.wakeAllowed : text.automation.wakeRefused,
                      )
                    }}
                  />
                  <span>
                    {t.allowed(v.name)}
                    <small className="aina-hint">
                      {v.project.name} · {whenOf(v)}
                    </small>
                  </span>
                </label>
              </li>
            ))}
        </ul>
      ) : null}
    </div>
  )
}
