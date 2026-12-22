import { type FormEvent, useEffect, useId, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { notify, reportFailure } from '../../state/feedback'
import { text } from '../../text'
import { absoluteTime } from '../format'

type Address = Output<'admin.list_open_addresses'>['addresses'][number]
const uses = ['browser', 'terminal', 'automation'] as const
type Use = Pick<Address, (typeof uses)[number]>

/** Splits on anything people put between numbers. null when a part is not a port. */
export function readPorts(raw: string): number[] | null {
  const parts = raw.split(/[\s,，、;；]+/).filter(Boolean)
  const ports = parts.map(Number)
  return ports.every((p) => Number.isInteger(p) && p >= 1 && p <= 65535) ? ports : null
}

/** Addresses inside the network that agents may reach. Nothing is listed until an admin adds it. */
export function OpenAddresses() {
  const id = useId()
  const t = text.admin.addresses
  const [addresses, setAddresses] = useState<readonly Address[] | null>(null)
  const [portsWrong, setPortsWrong] = useState(false)
  const [useMissing, setUseMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api.call('admin.list_open_addresses', {}).then((r) => setAddresses(r.addresses), reportFailure)
  }, [])

  const change = async (ask: Promise<{ addresses: Address[] }>, done: string) => {
    setBusy(true)
    try {
      setAddresses((await ask).addresses)
      notify(done, { type: 'success' })
      return true
    } catch (error) {
      reportFailure(error)
      return false
    } finally {
      setBusy(false)
    }
  }

  const open = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const formEl = e.currentTarget
    const form = new FormData(formEl)
    const ports = readPorts(String(form.get('ports') ?? ''))
    setPortsWrong(ports === null)
    if (ports === null) {
      formEl.querySelector<HTMLInputElement>('[name=ports]')?.focus()
      return
    }
    const on = (u: keyof Use) => form.get(u) === 'on'
    const use: Use = { browser: on('browser'), terminal: on('terminal'), automation: on('automation') }
    const missing = !uses.some((u) => use[u])
    setUseMissing(missing)
    if (missing) {
      formEl.querySelector<HTMLInputElement>('[name=browser]')?.focus()
      return
    }
    const input = {
      host: String(form.get('host') ?? ''),
      ports,
      ...use,
    }
    if (await change(api.call('admin.open_address', input), t.opened)) formEl.reset()
  }

  const setUse = (a: Address, use: Partial<Use>) => {
    const { browser, terminal, automation } = { ...a, ...use }
    const input = { addressId: a.id, browser, terminal, automation }
    return change(api.call('admin.set_address_use', input), text.admin.saved)
  }

  return (
    <section className="account-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{t.title}</h2>
      <p className="lead">{t.lead}</p>
      {addresses === null ? (
        <p className="muted">{text.admin.loading}</p>
      ) : addresses.length === 0 ? (
        <p className="muted">{t.empty}</p>
      ) : (
        <ul className="item-list" aria-label={t.title}>
          {addresses.map((a) => (
            <li key={a.id} className="item">
              <span className="item-main">
                <span className="item-title">
                  {a.host}
                  <span className="badge muted">{t.portsOf(a.ports)}</span>
                </span>
                <span className="item-meta">{t.meta(a.addedBy, absoluteTime(a.at))}</span>
              </span>
              <span className="item-actions">
                {uses.map((use) => (
                  <label key={use} className="check-row compact">
                    <input
                      type="checkbox"
                      checked={a[use]}
                      disabled={busy}
                      onChange={(e) => void setUse(a, { [use]: e.currentTarget.checked })}
                    />
                    <span>{t.uses[use]}</span>
                  </label>
                ))}
                <button
                  type="button"
                  className="button small"
                  disabled={busy}
                  aria-label={t.closeOf(a.host)}
                  onClick={() => void change(api.call('admin.close_address', { addressId: a.id }), t.closed)}
                >
                  {t.close}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <form className="account-form" onSubmit={(e) => void open(e)} aria-labelledby={`${id}-title`}>
        <div className="field">
          <label className="field-label" htmlFor={`${id}-host`}>
            {t.host}
          </label>
          <input
            className="input"
            id={`${id}-host`}
            name="host"
            required
            maxLength={255}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-describedby={`${id}-host-hint`}
          />
          <small className="field-hint" id={`${id}-host-hint`}>
            {t.hostHint}
          </small>
        </div>
        <div className="field">
          <label className="field-label" htmlFor={`${id}-ports`}>
            {t.ports}
          </label>
          <input
            className="input"
            id={`${id}-ports`}
            name="ports"
            autoComplete="off"
            aria-invalid={portsWrong || undefined}
            aria-describedby={`${id}-ports-hint`}
            onChange={() => setPortsWrong(false)}
          />
          <small className={portsWrong ? 'field-error' : 'field-hint'} id={`${id}-ports-hint`} aria-live="polite">
            {portsWrong ? t.portsWrong : t.portsHint}
          </small>
        </div>
        <fieldset className="check-group" aria-describedby={`${id}-warning ${id}-use-wrong`}>
          <legend className="field-label">{t.usedBy}</legend>
          {uses.map((use) => (
            <label key={use} className="check-row">
              <input type="checkbox" name={use} onChange={() => setUseMissing(false)} />
              <span>
                {t.uses[use]}
                <small className="field-hint">{t.reach[use]}</small>
              </span>
            </label>
          ))}
          <small className="field-hint" id={`${id}-warning`}>
            {t.warning}
          </small>
          <small className="field-error" id={`${id}-use-wrong`} aria-live="polite">
            {useMissing ? t.usedByWrong : null}
          </small>
        </fieldset>
        <div className="form-actions">
          <button type="submit" className="button primary" disabled={busy}>
            {t.open}
          </button>
        </div>
      </form>
    </section>
  )
}
