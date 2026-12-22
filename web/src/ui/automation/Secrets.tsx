import '../../styles/automation.css'
import { KeyRound } from 'lucide-react'
import { type FormEvent, useCallback, useEffect, useId, useState } from 'react'
import { api } from '../../api/client'
import type { Input, Output } from '../../api/contract'
import type { Project } from '../../domain'
import { failureOf, notify, reportFailure } from '../../state/feedback'
import { text } from '../../text'
import { absoluteTime, relativeTime } from '../format'
import { Confirm } from '../share/parts'

type Secret = Output<'secrets.mine'>['secrets'][number]
type Values = Input<'secrets.save_mine'>
const t = text.secrets

/** Where services want a key, by the names people know. */
const places = {
  bearer: { header: 'Authorization', prefix: 'Bearer ' },
  key: { header: 'X-API-Key', prefix: '' },
} as const
type Place = keyof typeof places | 'custom'
const placeOf = (s: { header: string; prefix: string }): Place =>
  (['bearer', 'key'] as const).find(
    (p) => places[p].header.toLowerCase() === s.header.toLowerCase() && places[p].prefix === s.prefix,
  ) ?? 'custom'

/** The reader's own secrets, or those of a project. Whoever may not change them sees their names. */
export function Secrets({ of, manages = true }: { of: Project | 'me'; manages?: boolean }) {
  const id = useId()
  const projectId = of === 'me' ? null : of.id
  const [secrets, setSecrets] = useState<readonly Secret[] | null>(null)
  const [names, setNames] = useState<readonly { id: string; name: string }[]>([])
  const [editing, setEditing] = useState<Secret | 'new' | null>(null)
  const [removing, setRemoving] = useState<Secret | null>(null)

  const load = useCallback(async () => {
    if (!projectId) return setSecrets((await api.call('secrets.mine', {})).secrets)
    const r = await api.call('secrets.of_project', { projectId })
    setSecrets(r.secrets)
    setNames(r.names)
  }, [projectId])
  useEffect(() => {
    load().catch(reportFailure)
  }, [load])

  const save = async (values: Values) => {
    await (projectId
      ? api.call('secrets.save_project', { projectId, ...values })
      : api.call('secrets.save_mine', values))
    notify(t.saved(values.name), { type: 'success' })
    setEditing(null)
    await load()
  }
  const remove = async (s: Secret) => {
    setRemoving(null)
    try {
      await (projectId
        ? api.call('secrets.delete_project', { projectId, secretId: s.id })
        : api.call('secrets.delete_mine', { secretId: s.id }))
      notify(t.removed(s.name), { type: 'success' })
      await load()
    } catch (error) {
      reportFailure(error)
    }
  }

  if (!secrets) return null
  // Members have nothing to do here until there is something to name.
  if (!manages && !names.length) return null
  return (
    <section className={projectId ? 'block secrets' : 'account-section secrets'} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className={projectId ? 'block-title' : undefined}>
        {projectId ? t.projectTitle : t.myTitle}
      </h2>
      <p className="field-hint">{!manages ? t.memberHint : projectId ? t.projectHint : t.myHint}</p>
      {manages ? <p className="field-hint">{t.risk}</p> : null}
      {manages ? (
        secrets.length ? (
          <ul className="item-list" aria-labelledby={`${id}-title`}>
            {secrets.map((s) => (
              <li key={s.id} className="item">
                <span className="item-icon" aria-hidden="true">
                  <KeyRound size={16} strokeWidth={1.75} />
                </span>
                <span className="item-main">
                  <span className="item-title">
                    {s.name}
                    {s.readable ? null : <span className="badge danger">{t.unreadable}</span>}
                  </span>
                  <span className="item-meta">{t.goesTo(s.sites)}</span>
                  <Uses secret={s} />
                </span>
                <span className="item-actions">
                  <button
                    type="button"
                    className="button small"
                    aria-label={t.editOf(s.name)}
                    onClick={() => setEditing(s)}
                  >
                    {t.edit}
                  </button>
                  <button
                    type="button"
                    className="button small danger"
                    aria-label={t.removeOf(s.name)}
                    onClick={() => setRemoving(s)}
                  >
                    {t.remove}
                  </button>
                </span>
                {editing !== 'new' && editing?.id === s.id ? (
                  <SecretForm secret={s} onSave={save} onClose={() => setEditing(null)} />
                ) : null}
              </li>
            ))}
          </ul>
        ) : null
      ) : (
        <ul className="item-list" aria-labelledby={`${id}-title`}>
          {names.map((s) => (
            <li key={s.id} className="item">
              <span className="item-title">{s.name}</span>
            </li>
          ))}
        </ul>
      )}
      {!manages ? null : editing === 'new' ? (
        <SecretForm secret={null} onSave={save} onClose={() => setEditing(null)} />
      ) : (
        <div className="form-actions">
          <button type="button" className="button small" onClick={() => setEditing('new')}>
            {t.add}
          </button>
        </div>
      )}
      <Confirm
        open={removing !== null}
        title={t.removeTitle(removing?.name ?? '')}
        body={t.removeBody}
        confirm={t.remove}
        danger
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && void remove(removing)}
      />
    </section>
  )
}

function Uses({ secret }: { secret: Secret }) {
  const [last] = secret.uses
  if (!last) return <span className="item-meta">{t.neverUsed}</span>
  return (
    <details className="item-meta">
      <summary>{t.lastUsed(last.by.name, relativeTime(last.at))}</summary>
      <ul className="secret-uses">
        {secret.uses.map((u, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two uses may be alike in everything, and the list only grows at its start
          <li key={i}>
            {absoluteTime(u.at)} · {u.by.name} · {u.method} {u.host} ·{' '}
            {/^\d+$/.test(u.result) ? u.result : t.didNotArrive}
          </li>
        ))}
      </ul>
    </details>
  )
}

function SecretForm({
  secret,
  onSave,
  onClose,
}: {
  secret: Secret | null
  onSave: (values: Values) => Promise<void>
  onClose: () => void
}) {
  const id = useId()
  const [place, setPlace] = useState<Place>(secret ? placeOf(secret) : 'bearer')
  const [problem, setProblem] = useState<{ field: string; message: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const formEl = e.currentTarget
    const form = new FormData(formEl)
    const said = (name: string) => String(form.get(name) ?? '')
    const value = said('value')
    setBusy(true)
    setProblem(null)
    try {
      await onSave({
        ...(secret ? { secretId: secret.id } : {}),
        name: said('name').trim(),
        sites: said('sites')
          .split(/[\s,，、;；]+/)
          .filter(Boolean),
        ...(place === 'custom' ? { header: said('header').trim(), prefix: said('prefix') } : places[place]),
        ...(value ? { value } : {}),
      })
    } catch (error) {
      setBusy(false)
      const failure = failureOf(error)
      const issue = failure.code === 'invalid' ? failure.issues?.[0] : undefined
      const field = issue && formEl.elements.namedItem(issue.path.split('.')[0] ?? '')
      if (!issue || !(field instanceof HTMLElement)) return reportFailure(error)
      setProblem({ field: issue.path.split('.')[0] ?? '', message: issue.message })
      requestAnimationFrame(() => field.focus())
    }
  }
  const field = (name: string) => ({
    id: `${id}-${name}`,
    name,
    'aria-invalid': problem?.field === name || undefined,
    'aria-describedby': problem?.field === name ? `${id}-problem` : undefined,
  })
  const wrong = (name: string) =>
    problem?.field === name ? (
      <small className="field-error" id={`${id}-problem`}>
        {problem.message}
      </small>
    ) : null

  return (
    <form className="token-form secret-form" onSubmit={(e) => void submit(e)} autoComplete="off">
      <div className="field">
        <label className="field-label" htmlFor={`${id}-name`}>
          {t.name}
        </label>
        <input
          className="input"
          required
          maxLength={64}
          autoComplete="off"
          // biome-ignore lint/a11y/noAutofocus: the person just asked for this form
          autoFocus
          defaultValue={secret?.name}
          placeholder={t.namePlaceholder}
          {...field('name')}
        />
        {wrong('name')}
      </div>
      <div className="field">
        <label className="field-label" htmlFor={`${id}-value`}>
          {t.value}
        </label>
        <input
          className="input mono"
          type="password"
          required={!secret?.readable}
          minLength={8}
          maxLength={8_000}
          // A password manager would take it for the reader's login to Aina.
          autoComplete="new-password"
          placeholder={secret?.readable ? t.valueKept : undefined}
          {...field('value')}
        />
        {wrong('value')}
      </div>
      <div className="field">
        <label className="field-label" htmlFor={`${id}-sites`}>
          {t.sites}
        </label>
        <input
          className="input"
          required
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          defaultValue={secret?.sites.join(', ')}
          placeholder="api.example.com"
          {...field('sites')}
        />
        <small className="field-hint">{t.sitesHint}</small>
        {wrong('sites')}
      </div>
      <div className="field">
        <label className="field-label" htmlFor={`${id}-place`}>
          {t.place}
        </label>
        <select
          className="input select"
          id={`${id}-place`}
          value={place}
          onChange={(e) => {
            const v = e.currentTarget.value
            setPlace(v === 'bearer' || v === 'key' ? v : 'custom')
          }}
        >
          {(['bearer', 'key', 'custom'] as const).map((p) => (
            <option key={p} value={p}>
              {t.places[p]}
            </option>
          ))}
        </select>
      </div>
      {place === 'custom' ? (
        <div className="automation-row">
          <input
            className="input mono"
            required
            maxLength={100}
            aria-label={t.header}
            placeholder={t.header}
            autoComplete="off"
            defaultValue={secret?.header}
            {...field('header')}
          />
          <input
            className="input mono"
            maxLength={50}
            aria-label={t.prefix}
            placeholder={t.prefix}
            autoComplete="off"
            defaultValue={secret?.prefix}
            {...field('prefix')}
          />
          {wrong('header')}
          {wrong('prefix')}
        </div>
      ) : null}
      <div className="form-actions">
        <button type="submit" className="button primary" disabled={busy}>
          {t.save}
        </button>
        <button type="button" className="button" onClick={onClose}>
          {t.cancel}
        </button>
      </div>
    </form>
  )
}
