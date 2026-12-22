import { useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import type { Project } from '../../domain'
import { reportFailure } from '../../state/feedback'
import { text } from '../../text'
import { absoluteTime } from '../format'
import { Confirm, CopyField } from '../share/parts'
import type { Act, Trigger } from './AutomationPage'

type Run = Output<'automation.runs'>['runs'][number]
type Detail = Output<'automation.run_detail'>

const t = text.automation

export function TriggerDetails({
  project,
  trigger,
  act,
  busy,
  readOnly,
  onEdit,
}: {
  project: Project
  trigger: Trigger
  act: Act
  busy: boolean
  readOnly: boolean
  onEdit: () => void
}) {
  const [confirming, setConfirming] = useState(false)
  const { source, action } = trigger
  const at = { projectId: project.id, triggerId: trigger.id }
  return (
    <>
      <dl className="fact-list">
        {source.kind === 'cron' ? (
          <>
            <dt>{t.nextThree}</dt>
            <dd>{source.next.map(absoluteTime).join('、')}</dd>
          </>
        ) : null}
        {action.kind === 'wake' ? (
          <>
            <dt>{t.message}</dt>
            <dd className="automation-message">{action.message}</dd>
          </>
        ) : (
          <>
            <dt>{t.url}</dt>
            <dd>
              {action.method} {action.url}
            </dd>
            {action.secretName ? (
              <>
                <dt>{t.secret}</dt>
                <dd>{action.secretName}</dd>
              </>
            ) : null}
          </>
        )}
        <dt>{t.savedBy}</dt>
        <dd>{trigger.savedBy.name}</dd>
      </dl>
      {source.kind === 'webhook' && !readOnly ? (
        <Hook project={project} trigger={trigger} signature={source.signature} act={act} busy={busy} />
      ) : null}
      {readOnly ? null : (
        <div className="form-actions">
          <button
            type="button"
            className="button small"
            disabled={busy || trigger.standing !== null}
            onClick={() => void act(() => api.call('automation.run', at), t.started)}
          >
            {t.runNow}
          </button>
          <button type="button" className="button small" onClick={onEdit}>
            {t.edit}
          </button>
          <button type="button" className="button small danger" disabled={busy} onClick={() => setConfirming(true)}>
            {t.remove}
          </button>
        </div>
      )}
      <Runs project={project} trigger={trigger} act={act} busy={busy} readOnly={readOnly} />
      <Confirm
        open={confirming}
        title={t.removeTitle(trigger.name)}
        body={t.removeBody}
        confirm={t.remove}
        danger
        onClose={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false)
          void act(() => api.call('automation.delete', at), t.removed(trigger.name))
        }}
      />
    </>
  )
}

/** Where the other service sends to, and whether it has to sign. */
function Hook({
  project,
  trigger,
  signature,
  act,
  busy,
}: {
  project: Project
  trigger: Trigger
  signature: string | null
  act: Act
  busy: boolean
}) {
  const [url, setUrl] = useState<string | null>(null)
  const [key, setKey] = useState<string | null>(null)
  const [renewing, setRenewing] = useState(false)
  const at = { projectId: project.id, triggerId: trigger.id }
  const { projectId, triggerId } = at
  useEffect(() => {
    api.call('automation.address', { projectId, triggerId, renew: false }).then((r) => setUrl(r.url), reportFailure)
  }, [projectId, triggerId])
  return (
    <div className="automation-hook">
      {url ? <CopyField label={t.hookUrl} value={url} copyLabel={t.copyUrl} /> : null}
      <p className="field-hint">{t.hookHint}</p>
      {key ? (
        <div className="link-result">
          <CopyField label={t.signingKey} value={key} copyLabel={t.copyKey} />
          <p>{t.signingOnce}</p>
        </div>
      ) : null}
      <div className="form-actions">
        <button type="button" className="button small ghost" disabled={busy} onClick={() => setRenewing(true)}>
          {t.renew}
        </button>
        <button
          type="button"
          className="button small ghost"
          disabled={busy}
          onClick={() =>
            void act(
              async () => {
                const r = await api.call('automation.set_signature', {
                  ...at,
                  signature: signature ? null : { header: 'X-Hub-Signature-256' },
                })
                setKey(r.key)
              },
              signature ? t.signingOff : t.signingOn,
            )
          }
        >
          {signature ? t.stopSigning : t.startSigning}
        </button>
      </div>
      {signature ? <p className="field-hint">{t.signedBy(signature)}</p> : null}
      <Confirm
        open={renewing}
        title={t.renewTitle}
        body={t.renewBody}
        confirm={t.renew}
        danger
        onClose={() => setRenewing(false)}
        onConfirm={() => {
          setRenewing(false)
          void act(async () => setUrl((await api.call('automation.address', { ...at, renew: true })).url), t.renewed)
        }}
      />
    </div>
  )
}

function Runs({
  project,
  trigger,
  act,
  busy,
  readOnly,
}: {
  project: Project
  trigger: Trigger
  act: Act
  busy: boolean
  readOnly: boolean
}) {
  const [runs, setRuns] = useState<readonly Run[] | null>(null)
  const [more, setMore] = useState(false)
  const [limit, setLimit] = useState(10)
  // `lastRun` is new each time the page asked again, and with it whatever happened since.
  const { lastRun } = trigger
  // biome-ignore lint/correctness/useExhaustiveDependencies: what ran since is what `lastRun` says
  useEffect(() => {
    let live = true
    api.call('automation.runs', { projectId: project.id, triggerId: trigger.id, limit }).then((r) => {
      if (!live) return
      setRuns(r.runs)
      setMore(r.more && limit < 50)
    }, reportFailure)
    return () => {
      live = false
    }
  }, [project.id, trigger.id, limit, lastRun?.id, lastRun?.state, lastRun?.attempts, lastRun?.times])

  if (!runs) return null
  return (
    <section aria-label={t.runsOf(trigger.name)}>
      <h3 className="field-label">{t.runs}</h3>
      {runs.length === 0 ? (
        <p className="muted">{t.noRuns}</p>
      ) : (
        <ul className="automation-runs">
          {runs.map((r) => (
            <li key={r.id}>
              <RunItem project={project} trigger={trigger} run={r} act={act} busy={busy} readOnly={readOnly} />
            </li>
          ))}
        </ul>
      )}
      {more ? (
        <button type="button" className="button small ghost" onClick={() => setLimit(50)}>
          {t.more}
        </button>
      ) : null}
    </section>
  )
}

/** When, what it came to, and behind it what was received and answered. */
function RunItem({
  project,
  trigger,
  run,
  act,
  busy,
  readOnly,
}: {
  project: Project
  trigger: Trigger
  run: Run
  act: Act
  busy: boolean
  readOnly: boolean
}) {
  const [detail, setDetail] = useState<Detail | null>(null)
  const problem = run.state === 'done' ? null : run.problem
  return (
    <details
      onToggle={(e) => {
        if (!e.currentTarget.open) return
        api.call('automation.run_detail', { projectId: project.id, runId: run.id }).then(setDetail, reportFailure)
      }}
    >
      <summary>
        <span className="badge" data-state={run.state}>
          {t.states[run.state]}
          {run.times > 1 ? ` ×${run.times}` : ''}
        </span>
        <span>{absoluteTime(run.scheduledFor ?? run.createdAt)}</span>
        <span className="item-meta">
          {t.runSources[run.source]}
          {run.by ? ` · ${run.by}` : ''}
          {run.late ? ` · ${t.late}` : ''}
          {run.status ? ` · ${run.status}` : ''}
        </span>
        {problem ? <span className="item-meta automation-problem">{problem.message}</span> : null}
      </summary>
      <div className="automation-run">
        {run.nextAt && run.attempts ? (
          <p className="item-meta">{t.again(run.attempts, absoluteTime(run.nextAt))}</p>
        ) : null}
        {detail?.hasContent ? (
          <>
            <h4 className="field-label">{t.received}</h4>
            <pre>{detail.content ?? t.notText}</pre>
          </>
        ) : null}
        {detail?.response ? (
          <>
            <h4 className="field-label">{t.answered}</h4>
            <pre>{detail.response}</pre>
          </>
        ) : null}
        {detail && !detail.hasContent && !detail.response ? <p className="muted">{t.nothingInIt}</p> : null}
        {run.hasContent && !readOnly ? (
          <button
            type="button"
            className="button small"
            disabled={busy || trigger.standing !== null}
            onClick={() =>
              void act(
                () => api.call('automation.run', { projectId: project.id, triggerId: trigger.id, runId: run.id }),
                t.started,
              )
            }
          >
            {t.replay}
          </button>
        ) : null}
      </div>
    </details>
  )
}
