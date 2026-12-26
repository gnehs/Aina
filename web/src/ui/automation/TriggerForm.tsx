import { noAutofill } from '@aina/ui/no-autofill'
import '../../styles/passwords.css'
import { Button } from '@aina/ui'
import { TimeField } from '@aina/ui/date'
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { Input, Output } from '../../api/contract'
import type { Project } from '../../domain'
import { failureOf, notify, reportFailure } from '../../state/feedback'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { absoluteTime } from '../format'
import { PasswordsLink } from '../passwords/PasswordsLink'
import { useAfterPasswords } from '../passwords/useAfterPasswords'
import { useUnsaved } from '../unsaved'
import { AppFields, useApps } from './AppFields'
import type { Trigger } from './AutomationPage'
import { cronOf, type Picked, type Preset, presets, readSchedule } from './schedule'

type Save = Input<'automation.save'>
type Usable = Output<'secrets.of_project'>['usable']

const t = text.automation
const f = t.form
const methods = ['POST', 'GET', 'PUT', 'PATCH', 'DELETE', 'HEAD'] as const
const plain = new Set<string>(['GET', 'HEAD'])

/** `Name: value` on each line. null when a line is something else. */
function readHeaders(raw: string): Record<string, string> | null {
  const lines = raw.split('\n').filter((l) => l.trim())
  const read = lines.map((l) => l.match(/^\s*([^:\s]+)\s*:\s*(.*?)\s*$/))
  return read.every((m) => m !== null) ? Object.fromEntries(read.map((m) => [m[1], m[2]])) : null
}

export function TriggerForm({
  project,
  trigger,
  onClose,
}: {
  project: Project
  trigger: Trigger | null
  /** With the id of what was saved, or null. */
  onClose: (saved: string | null) => void
}) {
  const id = useId()
  const first = useRef<HTMLInputElement>(null)
  const { source, action } = trigger ?? {}
  const call = action?.kind === 'call' ? action : null
  const app = action?.kind === 'app' ? action : null
  const apps = useApps(project)
  const [does, setDoes] = useState<'call' | 'app'>(action?.kind ?? 'call')
  const [on, setOn] = useState<'cron' | 'webhook'>(source?.kind ?? 'cron')
  const [picked, setPicked] = useState<Picked>(() => readSchedule(source?.kind === 'cron' ? source.cron : '0 9 * * *'))
  const mine = useWorkspace((s) => s.me?.timezone ?? 'UTC')
  const [timezone, setTimezone] = useState(source?.kind === 'cron' ? source.timezone : mine)
  const [method, setMethod] = useState<string>(call?.method ?? 'POST')
  const [forward, setForward] = useState(call?.forward ?? false)
  /** null until they are read. */
  const [keys, setKeys] = useState<Usable | null>(null)
  const secrets = keys ?? []
  const [problems, setProblems] = useState<Readonly<Record<string, string>>>({})
  const [busy, setBusy] = useState(false)
  const [changed, setChanged] = useState(false)
  const [question] = useUnsaved(changed)
  const cron = cronOf(picked)
  const next = usePreview(project, on === 'cron' ? cron : null, timezone)

  const readKeys = useCallback(
    () => void api.call('secrets.of_project', { projectId: project.id }).then((r) => setKeys(r.usable), reportFailure),
    [project.id],
  )
  useEffect(() => {
    first.current?.focus()
    readKeys()
  }, [readKeys])
  useAfterPasswords(readKeys)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const formEl = e.currentTarget
    const form = new FormData(formEl)
    const said = (name: string) => String(form.get(name) ?? '').trim()
    const node = apps.find((n) => n.id === said('nodeId'))
    const headers = readHeaders(said('headers'))
    if (!headers) return void show(formEl, { headers: f.headersWrong })
    const secret = secrets.find((s) => s.id === said('secretId'))
    const sends = !plain.has(method) && !(on === 'webhook' && forward)
    const what: Save['action'] =
      does === 'app' && node
        ? { kind: 'app', nodeId: node.id, ...(on === 'webhook' && { hook: said('hook') }) }
        : {
            kind: 'call',
            method: methods.find((m) => m === method) ?? 'POST',
            url: said('url'),
            headers,
            ...(sends && said('body') ? { body: said('body') } : {}),
            forward: on === 'webhook' && forward && !plain.has(method),
            ...(secret ? { secretId: secret.id } : {}),
          }
    setBusy(true)
    try {
      const saved = await api.call('automation.save', {
        projectId: project.id,
        ...(trigger ? { triggerId: trigger.id } : {}),
        name: said('name'),
        source: on === 'cron' ? { kind: 'cron', cron, timezone } : { kind: 'webhook' },
        action: what,
      })
      notify(trigger ? t.changed(saved.name) : t.added(saved.name), { type: 'success' })
      onClose(saved.id)
    } catch (error) {
      setBusy(false)
      const failure = failureOf(error)
      const issues = failure.code === 'invalid' ? failure.issues : []
      // `action.headers.x-key` belongs to the field for all headers.
      const found = issues.map((i) => [i.path.replace(/^(action|source)\./, '').split('.')[0], i.message])
      if (!show(formEl, Object.fromEntries(found))) reportFailure(error)
    }
  }
  /** false when none of them is about a field on screen. */
  const show = (formEl: HTMLFormElement, found: Record<string, string>): boolean => {
    setProblems(found)
    const field = Object.keys(found)
      .map((name) => formEl.elements.namedItem(name))
      .find((el) => el instanceof HTMLElement)
    if (!field) return false
    requestAnimationFrame(() => field.focus())
    return true
  }
  const field = (name: string, hint = false) => ({
    id: `${id}-${name}`,
    name,
    'aria-invalid': name in problems || undefined,
    'aria-describedby':
      [hint ? `${id}-${name}-hint` : '', name in problems ? `${id}-${name}-problem` : ''].filter(Boolean).join(' ') ||
      undefined,
  })
  const problem = (name: string) =>
    problems[name] ? (
      <small className="aina-error" id={`${id}-${name}-problem`}>
        {problems[name]}
      </small>
    ) : null

  return (
    <form
      className="page automation-form"
      aria-labelledby={`${id}-title`}
      onChange={() => setChanged(true)}
      onSubmit={(e) => void submit(e)}
    >
      {question}
      <h1 id={`${id}-title`} className="page-title">
        {trigger ? f.editTitle : f.newTitle}
      </h1>
      <div className="aina-field">
        <label className="aina-label" htmlFor={`${id}-name`}>
          {f.name}
        </label>
        <input
          ref={first}
          className="aina-input"
          required
          maxLength={100}
          {...noAutofill}
          defaultValue={trigger?.name ?? ''}
          placeholder={f.namePlaceholder}
          {...field('name')}
        />
        {problem('name')}
      </div>

      <fieldset className="check-group">
        <legend className="automation-section">{f.when}</legend>
        <div className="automation-choice">
          {(['cron', 'webhook'] as const).map((k) => (
            <label key={k} className="check-row compact">
              <input type="radio" name="on" checked={on === k} onChange={() => setOn(k)} />
              <span>{t.sources[k]}</span>
            </label>
          ))}
        </div>
        {on === 'webhook' ? (
          <p className="aina-hint">{f.webhookHint}</p>
        ) : (
          <>
            <div className="automation-row">
              <select
                className="aina-input aina-select"
                aria-label={f.repeat}
                value={picked.preset}
                onChange={(e) => {
                  const preset = presets.find((p): p is Preset => p === e.currentTarget.value) ?? 'daily'
                  setPicked({ ...picked, preset, cron })
                }}
              >
                {presets.map((p) => (
                  <option key={p} value={p}>
                    {t.schedule.presets[p]}
                  </option>
                ))}
              </select>
              {picked.preset === 'weekly' ? (
                <select
                  className="aina-input aina-select"
                  aria-label={f.weekday}
                  value={picked.weekday}
                  onChange={(e) => setPicked({ ...picked, weekday: Number(e.currentTarget.value) })}
                >
                  {t.schedule.weekdays.map((d, i) => (
                    <option key={d} value={i}>
                      {f.weekdayName(d)}
                    </option>
                  ))}
                </select>
              ) : null}
              {picked.preset === 'custom' ? (
                <input
                  className="aina-input mono"
                  aria-label={f.cron}
                  required
                  maxLength={200}
                  {...noAutofill}
                  spellCheck={false}
                  value={picked.cron}
                  onChange={(e) => setPicked({ ...picked, cron: e.currentTarget.value })}
                  {...field('cron')}
                />
              ) : picked.preset === 'hourly' ? null : (
                <TimeField
                  aria-label={f.time}
                  required
                  value={picked.time}
                  onChange={(e) => setPicked({ ...picked, time: e.currentTarget.value || picked.time })}
                />
              )}
              <select
                className="aina-input aina-select"
                aria-label={f.timezone}
                value={timezone}
                onChange={(e) => setTimezone(e.currentTarget.value)}
                {...field('timezone')}
              >
                {[...new Set([timezone, ...Intl.supportedValuesOf('timeZone')])].map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            </div>
            {picked.preset === 'custom' ? <p className="aina-hint">{f.cronHint}</p> : null}
            {problem('cron')}
            {problem('timezone')}
            <p className="aina-hint" aria-live="polite">
              {next === null ? f.cronWrong : next.length ? f.nextTimes(next.map(absoluteTime)) : ''}
            </p>
          </>
        )}
      </fieldset>

      <fieldset className="check-group">
        <legend className="automation-section">{f.what}</legend>
        {apps.length || app ? (
          <div className="automation-choice">
            {(['call', 'app'] as const).map((k) => (
              <label key={k} className="check-row compact">
                <input type="radio" name="does" checked={does === k} onChange={() => setDoes(k)} />
                <span>{f.does[k]}</span>
              </label>
            ))}
          </div>
        ) : null}
        {does === 'app' ? (
          <AppFields
            apps={apps}
            chosen={app?.nodeId ?? null}
            hook={app?.hook ?? null}
            webhook={on === 'webhook'}
            field={field}
            problem={problem}
          />
        ) : (
          <>
            <div className="aina-field">
              <label className="aina-label" htmlFor={`${id}-url`}>
                {t.url}
              </label>
              <div className="automation-url">
                <select
                  className="aina-input aina-select"
                  aria-label={f.method}
                  value={method}
                  onChange={(e) => setMethod(e.currentTarget.value)}
                >
                  {methods.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
                <input
                  className="aina-input"
                  type="url"
                  required
                  maxLength={2_000}
                  {...noAutofill}
                  defaultValue={call?.url ?? ''}
                  placeholder="https://"
                  {...field('url')}
                />
              </div>
              {problem('url')}
            </div>
            <div className="aina-field">
              <label className="aina-label" htmlFor={`${id}-secretId`}>
                {t.secret}
              </label>
              {/* Keyed by what there is to choose: the names arrive after the form. */}
              <select
                key={secrets.length}
                className="aina-input aina-select"
                defaultValue={call?.secretId ?? ''}
                {...field('secretId', true)}
              >
                <option value="">{f.noSecret}</option>
                {secrets.map((s) => (
                  <option key={s.id} value={s.id}>
                    {f.secretOf(s.name, s.sites)}
                  </option>
                ))}
              </select>
              <small className="aina-hint" id={`${id}-secretId-hint`}>
                {f.secretHint}
              </small>
              {keys?.length === 0 ? (
                <small className="aina-hint">
                  <PasswordsLink projectId={project.id}>{f.addSecret}</PasswordsLink>
                </small>
              ) : null}
              {problem('secretId')}
            </div>
            {plain.has(method) ? null : (
              <>
                {on === 'webhook' ? (
                  <label className="check-row">
                    <input type="checkbox" checked={forward} onChange={(e) => setForward(e.currentTarget.checked)} />
                    <span>{f.forward}</span>
                  </label>
                ) : null}
                {on === 'webhook' && forward ? null : (
                  <div className="aina-field">
                    <label className="aina-label" htmlFor={`${id}-body`}>
                      {f.body}
                    </label>
                    <textarea
                      className="aina-input mono"
                      {...noAutofill}
                      rows={4}
                      maxLength={64_000}
                      spellCheck={false}
                      defaultValue={call?.body ?? ''}
                      placeholder='{"text": "…"}'
                      {...field('body')}
                    />
                    {problem('body')}
                  </div>
                )}
              </>
            )}
            <div className="aina-field">
              <label className="aina-label" htmlFor={`${id}-headers`}>
                {f.headers}
              </label>
              <textarea
                className="aina-input mono"
                {...noAutofill}
                rows={2}
                spellCheck={false}
                defaultValue={Object.entries(call?.headers ?? {})
                  .map(([k, v]) => `${k}: ${v}`)
                  .join('\n')}
                placeholder="X-Source: aina"
                {...field('headers', true)}
              />
              <small className="aina-hint" id={`${id}-headers-hint`}>
                {f.headersHint}
              </small>
              {problem('headers')}
            </div>
          </>
        )}
      </fieldset>

      <div className="form-actions">
        <Button type="submit" variant="primary" disabled={busy}>
          {f.save}
        </Button>
        <Button onClick={() => onClose(null)}>{f.cancel}</Button>
      </div>
    </form>
  )
}

/** The next three times, [] while asking, null when there are none. */
function usePreview(project: Project, cron: string | null, timezone: string) {
  const [next, setNext] = useState<readonly string[] | null>([])
  useEffect(() => {
    if (!cron) return setNext([])
    let live = true
    const timer = setTimeout(() => {
      api.call('automation.preview', { projectId: project.id, cron, timezone }).then(
        (r) => live && setNext(r.next),
        () => live && setNext([]),
      )
    }, 250)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [project.id, cron, timezone])
  return next
}
