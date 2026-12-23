import { AinaIcon, Button, Dialog, DialogClose, Field, Form, Inline, Input, MenuItem } from '@aina/ui'
import '../../styles/automation.css'
import { useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { notify, reportFailure } from '../../state/feedback'
import { text } from '../../text'
import { WakeAsk, whenOf } from '../automation/AutomationPage'
import { SettingRow, SwitchRow } from '../parts'
import { MoreMenu } from './parts'

export type Wakes = Output<'agents.wakes'>
type Of = { readonly id: Wakes['agents'][number]['id'] }
const t = text.agents.wake

const wakesOf = (agent: Of, wakes: Wakes) =>
  wakes.triggers.filter((v) => v.action.kind === 'wake' && v.action.agentId === agent.id)

function useAct(reload: () => Promise<void>) {
  const [busy, setBusy] = useState(false)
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
  return { busy, act }
}

/** The automations that want to wake an agent and wait for its owner to say so. */
export function WakeAsks({ agent, wakes, reload }: { agent: Of; wakes: Wakes; reload: () => Promise<void> }) {
  const { busy, act } = useAct(reload)
  const asks = wakesOf(agent, wakes).filter((v) => v.consent === null)
  if (asks.length === 0) return null
  return (
    <div className="agent-asks">
      {asks.map((v) => (
        <WakeAsk key={v.id} trigger={v} act={act} busy={busy} from={v.project.name} />
      ))}
    </div>
  )
}

export const wakeOf = (agent: Of, wakes: Wakes) => wakes.agents.find((a) => a.id === agent.id)

/** Where one agent is woken, and what may wake it. */
export function AgentWake({
  agent,
  name,
  wakes,
  reload,
  editing,
  onEdit: setEditing,
}: {
  agent: Of
  name: string
  wakes: Wakes
  reload: () => Promise<void>
  /** Its form can be asked for from outside, where it says that the address is missing. */
  editing: boolean
  onEdit: (editing: boolean) => void
}) {
  const { busy, act } = useAct(reload)
  const own = wakeOf(agent, wakes)

  const save = async (form: FormData) => {
    const token = String(form.get('token') ?? '').trim()
    const url = String(form.get('url') ?? '').trim()
    const input = { agentId: agent.id, url, ...(token ? { token } : {}) }
    if (await act(() => api.call('agents.set_wake', input), t.saved)) setEditing(false)
  }

  return (
    <>
      <SettingRow
        title={t.url}
        hint={
          <>
            {own?.url ?? t.hint}
            {own && !own.readable ? <span className="aina-error">{t.unreadable}</span> : null}
          </>
        }
      >
        {(tied) => (
          <span className="setting-actions">
            <Button {...tied} aria-label={t.editOf(name)} onClick={() => setEditing(true)}>
              {own?.url ? t.edit : t.set}
            </Button>
            {own?.url ? (
              <MoreMenu label={t.more(name)}>
                <MenuItem
                  danger
                  disabled={busy}
                  onSelect={() =>
                    void act(() => api.call('agents.set_wake', { agentId: agent.id, url: null }), t.cleared)
                  }
                >
                  <AinaIcon name="trash-bin-minimalistic" />
                  {t.clear}
                </MenuItem>
              </MoreMenu>
            ) : null}
          </span>
        )}
      </SettingRow>
      {wakesOf(agent, wakes)
        .filter((v) => v.consent !== null)
        .map((v) => (
          <SwitchRow
            key={v.id}
            title={t.allowed(v.name)}
            hint={`${v.project.name} · ${whenOf(v)}`}
            checked={v.consent === 'granted'}
            disabled={busy}
            onChange={(allowed) =>
              act(
                () => api.call('agents.allow_wake', { triggerId: v.id, allowed }),
                allowed ? text.automation.wakeAllowed : text.automation.wakeRefused,
              )
            }
          />
        ))}
      <Dialog title={t.editOf(name)} open={editing} onOpenChange={setEditing}>
        <Form onSubmit={save} autoComplete="off">
          <Field label={t.url} hint={`${t.hint}${t.ask}`}>
            <Input
              name="url"
              type="url"
              required
              maxLength={2_000}
              autoComplete="off"
              defaultValue={own?.url ?? ''}
              placeholder="https://"
            />
          </Field>
          <Field label={t.token} hint={t.tokenHint}>
            <Input
              className="mono"
              name="token"
              type="password"
              minLength={8}
              maxLength={2_000}
              autoComplete="new-password"
              placeholder={own?.hasToken && own.readable ? t.tokenKept : undefined}
            />
          </Field>
          <Inline end>
            <DialogClose>{text.agents.cancel}</DialogClose>
            <Button type="submit" variant="primary">
              {text.agents.save}
            </Button>
          </Inline>
        </Form>
      </Dialog>
    </>
  )
}
