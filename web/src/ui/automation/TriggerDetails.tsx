import { AinaIcon, Button, IconButton } from '@aina/ui'
import { useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import type { Project } from '../../domain'
import { reportFailure } from '../../state/feedback'
import { openSettings } from '../../state/router'
import { text } from '../../text'
import { absoluteTime, comingTime } from '../format'
import { Field } from '../main/Details'
import { AgentAvatar, Waiting } from '../parts'
import { Confirm, CopyField } from '../share/parts'
import { type Act, type Trigger, Trouble, whatOf, whenOf } from './AutomationPage'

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
    <div className="automation-details">
      <Trouble trigger={trigger} />
      {readOnly ? null : (
        <div className="automation-actions">
          {trigger.yours && trigger.standing?.code === 'agent_no_address' ? (
            <Button small onClick={() => openSettings('agents')}>
              {t.form.giveAddress}
            </Button>
          ) : (
            <Button
              small
              disabled={busy || trigger.standing !== null}
              onClick={() => void act(() => api.call('automation.run', at), t.started)}
            >
              {t.runNow}
            </Button>
          )}
          <Button small onClick={onEdit}>
            {t.edit}
          </Button>
          <IconButton label={t.remove} disabled={busy} onClick={() => setConfirming(true)}>
            <AinaIcon name="trash-bin-trash" />
          </IconButton>
        </div>
      )}
      <dl className="details-fields">
        <Field label={t.form.when}>{whenOf(trigger)}</Field>
        {source.kind === 'cron' ? (
          <Field label={t.nextThree}>
            <ul>
              {source.next.map((at) => (
                <li key={at}>{comingTime(at)}</li>
              ))}
            </ul>
          </Field>
        ) : null}
        {action.kind === 'wake' ? (
          <Field label={t.form.agent}>
            {action.agent ? <AgentAvatar agent={action.agent} size={20} beside /> : null}
            {whatOf(trigger)}
          </Field>
        ) : (
          <>
            <Field label={t.url}>
              <span>
                {action.method} {action.url}
              </span>
            </Field>
            {action.secretName ? <Field label={t.secret}>{action.secretName}</Field> : null}
          </>
        )}
        <Field label={t.savedBy}>{trigger.savedBy.name}</Field>
      </dl>
      {action.kind === 'wake' ? (
        <section>
          <h3>{t.message}</h3>
          <p className="automation-message">{action.message}</p>
        </section>
      ) : null}
      {source.kind === 'webhook' && !readOnly ? (
        <Hook project={project} trigger={trigger} signature={source.signature} act={act} busy={busy} />
      ) : null}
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
    </div>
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
    <section className="automation-hook">
      {url ? <CopyField label={t.hookUrl} value={url} copyLabel={t.copyUrl} /> : null}
      <p className="automation-about">{t.hookHint}</p>
      {key ? (
        <div className="link-result">
          <CopyField label={t.signingKey} value={key} copyLabel={t.copyKey} />
          <p>{t.signingOnce}</p>
        </div>
      ) : null}
      <div className="form-actions">
        <Button small variant="ghost" disabled={busy} onClick={() => setRenewing(true)}>
          {t.renew}
        </Button>
        <Button
          small
          variant="ghost"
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
        </Button>
      </div>
      {signature ? <p className="automation-about">{t.signedBy(signature)}</p> : null}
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
    </section>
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

  return (
    <section aria-label={t.runsOf(trigger.name)}>
      <h3>{t.runs}</h3>
      {runs === null ? (
        <Waiting count={2} />
      ) : runs.length === 0 ? (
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
        <Button small variant="ghost" onClick={() => setLimit(50)}>
          {t.more}
        </Button>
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
        <span className="automation-state" data-state={run.state}>
          {run.state === 'done' ? (
            <AinaIcon name="check-circle" />
          ) : run.state === 'failed' ? (
            <AinaIcon name="danger-circle" />
          ) : (
            <AinaIcon name="clock-circle" />
          )}
          {t.states[run.state]}
          {run.times > 1 ? ` ×${run.times}` : ''}
        </span>
        <span className="automation-when">{absoluteTime(run.scheduledFor ?? run.createdAt)}</span>
        <span className="automation-from">
          {t.runSources[run.source]}
          {run.by ? ` · ${run.by}` : ''}
          {run.late ? ` · ${t.late}` : ''}
          {run.status ? ` · ${run.status}` : ''}
        </span>
        {problem ? <span className="automation-why">{problem.message}</span> : null}
      </summary>
      <div className="automation-run">
        {run.nextAt && run.attempts ? <p>{t.again(run.attempts, absoluteTime(run.nextAt))}</p> : null}
        {detail?.hasContent ? (
          <>
            <h4>{t.received}</h4>
            <pre>{detail.content ?? t.notText}</pre>
          </>
        ) : null}
        {detail?.response ? (
          <>
            <h4>{t.answered}</h4>
            <pre>{detail.response}</pre>
          </>
        ) : null}
        {detail && !detail.hasContent && !detail.response ? <p className="muted">{t.nothingInIt}</p> : null}
        {run.hasContent && !readOnly ? (
          <Button
            small
            disabled={busy || trigger.standing !== null}
            onClick={() =>
              void act(
                () => api.call('automation.run', { projectId: project.id, triggerId: trigger.id, runId: run.id }),
                t.started,
              )
            }
          >
            {t.replay}
          </Button>
        ) : null}
      </div>
    </details>
  )
}
