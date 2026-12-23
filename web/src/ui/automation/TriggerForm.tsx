import { AinaIcon, Button } from '@aina/ui'
import { TimeField } from '@aina/ui/date'
import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { Input, Output } from '../../api/contract'
import type { Project } from '../../domain'
import { failureOf, notify, reportFailure } from '../../state/feedback'
import { openSettings } from '../../state/router'
import { text } from '../../text'
import { absoluteTime } from '../format'
import type { Listing, Trigger } from './AutomationPage'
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
  listing,
  trigger,
  onClose,
}: {
  project: Project
  listing: Listing
  trigger: Trigger | null
  /** With the id of what was saved, or null. */
  onClose: (saved: string | null) => void
}) {
  const id = useId()
  const first = useRef<HTMLInputElement>(null)
  const { source, action } = trigger ?? {}
  const call = action?.kind === 'call' ? action : null
  const [on, setOn] = useState<'cron' | 'webhook'>(source?.kind ?? 'cron')
  const [picked, setPicked] = useState<Picked>(() => readSchedule(source?.kind === 'cron' ? source.cron : '0 9 * * *'))
  const [timezone, setTimezone] = useState(source?.kind === 'cron' ? source.timezone : 'Asia/Taipei')
  const [does, setDoes] = useState<'wake' | 'call'>(action?.kind ?? (listing.agents.length ? 'wake' : 'call'))
  const [agentId, setAgentId] = useState<string>(
    action?.kind === 'wake' ? (action.agentId ?? '') : (listing.agents[0]?.id ?? ''),
  )
  // The list is asked for again every few seconds, so an address given meanwhile counts here too.
  const agent = listing.agents.find((a) => a.id === agentId)
  /** Nothing can wake this one yet: it is saved, and stays off until it has an address. */
  const unreachable = does === 'wake' && agent !== undefined && !agent.hasAddress
  const [method, setMethod] = useState<string>(call?.method ?? 'POST')
  const [forward, setForward] = useState(call?.forward ?? false)
  const [secrets, setSecrets] = useState<Usable>([])
  const [problems, setProblems] = useState<Readonly<Record<string, string>>>({})
  const [busy, setBusy] = useState(false)
  const cron = cronOf(picked)
  const next = usePreview(project, on === 'cron' ? cron : null, timezone)

  useEffect(() => {
    first.current?.focus()
    api.call('secrets.of_project', { projectId: project.id }).then((r) => setSecrets(r.usable), reportFailure)
  }, [project.id])

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const formEl = e.currentTarget
    const form = new FormData(formEl)
    const said = (name: string) => String(form.get(name) ?? '').trim()
    const headers = readHeaders(said('headers'))
    if (does === 'call' && !headers) return void show(formEl, { headers: f.headersWrong })
    const secret = secrets.find((s) => s.id === said('secretId'))
    let what: Save['action']
    if (does === 'wake') {
      if (!agent) return void show(formEl, { agentId: f.agentMissing })
      what = { kind: 'wake', agentId: agent.id, message: said('message') }
    } else {
      const sends = !plain.has(method) && !(on === 'webhook' && forward)
      what = {
        kind: 'call',
        method: methods.find((m) => m === method) ?? 'POST',
        url: said('url'),
        headers: headers ?? {},
        ...(sends && said('body') ? { body: said('body') } : {}),
        forward: on === 'webhook' && forward && !plain.has(method),
        ...(secret ? { secretId: secret.id } : {}),
      }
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
      if (unreachable && saved.paused === null) {
        await api.call('automation.set_paused', { projectId: project.id, triggerIds: [saved.id], paused: true })
      }
      notify(unreachable ? t.keptOff(saved.name) : trigger ? t.changed(saved.name) : t.added(saved.name), {
        type: 'success',
      })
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
    <form className="page automation-form" aria-labelledby={`${id}-title`} onSubmit={(e) => void submit(e)}>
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
          autoComplete="off"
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
                  autoComplete="off"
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
                {[...new Set([timezone, 'Asia/Taipei', ...Intl.supportedValuesOf('timeZone')])].map((z) => (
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
        <div className="automation-choice">
          {(['wake', 'call'] as const).map((k) => (
            <label key={k} className="check-row compact">
              <input type="radio" name="does" checked={does === k} onChange={() => setDoes(k)} />
              <span>{f.does[k]}</span>
            </label>
          ))}
        </div>
        {does === 'wake' ? (
          <>
            <div className="aina-field">
              <label className="aina-label" htmlFor={`${id}-agentId`}>
                {f.agent}
              </label>
              <select
                className="aina-input aina-select"
                required
                value={agent?.id ?? ''}
                onChange={(e) => setAgentId(e.currentTarget.value)}
                {...field('agentId', agent !== undefined && (unreachable || !agent.yours))}
              >
                {agent ? null : <option value="">{listing.agents.length ? f.pickAgent : f.noAgents}</option>}
                {listing.agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {f.agentOf(text.agents.label(a.name, a.system), a.owner)}
                  </option>
                ))}
              </select>
              {!agent ? null : unreachable ? (
                <div className="automation-unreachable" id={`${id}-agentId-hint`}>
                  <AinaIcon name="danger-circle" />
                  <p>{agent.yours ? f.noAddress : f.noAddressOf(agent.owner)}</p>
                  {agent.yours ? (
                    <Button small onClick={() => openSettings('agents')}>
                      {f.giveAddress}
                    </Button>
                  ) : null}
                </div>
              ) : agent.yours ? null : (
                <small className="aina-hint" id={`${id}-agentId-hint`}>
                  {f.asksOwner(agent.owner)}
                </small>
              )}
              {problem('agentId')}
            </div>
            <div className="aina-field">
              <label className="aina-label" htmlFor={`${id}-message`}>
                {t.message}
              </label>
              <textarea
                className="aina-input"
                required
                rows={4}
                maxLength={8_000}
                defaultValue={action?.kind === 'wake' ? action.message : ''}
                placeholder={f.messagePlaceholder}
                {...field('message')}
              />
              {problem('message')}
            </div>
          </>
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
                  autoComplete="off"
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
          {unreachable ? f.saveOff : f.save}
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
