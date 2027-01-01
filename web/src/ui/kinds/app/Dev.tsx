/** The 「開發」 page of an APP's details and the errors under it: working on it live, and its code. */
import { AinaIcon, Button } from '@aina/ui'
import { useEffect, useRef, useState } from 'react'
import { text } from '../../../text'
import { copyText } from '../../clipboard'
import { relativeTime } from '../../format'
import { DetailsAction } from '../../main/Details'
import { CopyField } from '../../share/parts'
import { OpenLink } from './parts'
import { type AppStore, useAppState } from './store'

const t = text.app

export function DevPage({ store, onErrors }: { store: AppStore; onErrors: () => void }) {
  const { app } = useAppState(store)
  if (!app) return null
  const errors = app.runtimeErrors.length
  return (
    <>
      {errors ? (
        <ul className="details-actions">
          <DetailsAction
            row="errors"
            icon={<AinaIcon name="bug" />}
            label={t.page.errors}
            value={t.row.errors(errors)}
            warn
            more
            onPress={onErrors}
          />
        </ul>
      ) : null}
      {app.devUrl ? (
        <section aria-labelledby="app-dev">
          <h3 id="app-dev" className="block-title">
            {t.dev}
          </h3>
          <p className="app-version-meta">{t.devLead}</p>
          <div className="app-actions">
            <Copy value={`cd ~/app/${app.folder} && aina-dev`} label={t.copyCommand} field={t.devCommand} />
            <OpenLink href={app.devUrl}>{t.devOpen}</OpenLink>
          </div>
        </section>
      ) : null}
      <section aria-labelledby="app-code">
        <h3 id="app-code" className="block-title">
          {t.agentTitle}
        </h3>
        <p className="app-version-meta">{t.agentLead}</p>
        <div className="app-actions">
          <Copy value={app.repo} label={t.copyRepo} field={t.repo} />
          <Copy value={app.folder} label={t.copyFolder} field={t.folder} />
        </div>
      </section>
    </>
  )
}

/** A button that copies. Only where the browser will not, the text is shown for the person to select. */
function Copy({ value, label, field }: { value: string; label: string; field: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = async () => {
    clearTimeout(timer.current)
    const done = (await copyText(value)) === 'copied'
    setState(done ? 'copied' : 'failed')
    if (done) timer.current = setTimeout(() => setState('idle'), 2000)
  }
  return (
    <>
      <Button small onClick={() => void copy()}>
        <AinaIcon name={state === 'copied' ? 'check' : 'copy'} />
        {state === 'copied' ? t.copied : label}
      </Button>
      <span className="visually-hidden" role="status">
        {state === 'copied' ? t.copied : state === 'failed' ? text.agents.copyFailed : ''}
      </span>
      {state === 'failed' ? (
        <div className="app-copy-failed">
          <CopyField label={field} value={value} copyLabel={t.copy} />
        </div>
      ) : null}
    </>
  )
}

export function ErrorsPage({ store }: { store: AppStore }) {
  const { app } = useAppState(store)
  if (!app) return null
  return (
    <ul className="app-errors">
      {app.runtimeErrors.map((e) => (
        <li key={`${e.buildId}${e.message}${e.lastAt}`}>
          <p>{e.message}</p>
          <p className="app-version-meta">{t.errorMeta(e.number, e.count, relativeTime(e.lastAt))}</p>
          {e.stack ? <pre>{e.stack}</pre> : null}
        </li>
      ))}
    </ul>
  )
}
