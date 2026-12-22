import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import { useEffect, useId, useState } from 'react'
import { ApiError, api } from '../api/client'
import type { Output } from '../api/contract'
import { notify } from '../state/feedback'
import { recallView } from '../state/lastView'
import { text } from '../text'
import { type ExportTarget, setPanel, useExportTarget, usePanel } from './overlays'
import '../styles/auth.css'

const t = text.exporting

type Format = 'xlsx' | 'csv' | 'docx' | 'md'
const formats: Record<ExportTarget['kind'], readonly Format[]> = {
  sheet: ['xlsx', 'csv'],
  database: ['xlsx', 'csv'],
  doc: ['docx', 'md'],
}

/** By path, so it goes through whatever serves this page, the development proxy included. */
function download({ url, name }: { url: string; name: string }) {
  const a = document.createElement('a')
  a.href = new URL(url).pathname
  a.download = name
  a.click()
}

const viewGone = (e: unknown) =>
  e instanceof ApiError && e.failure.code === 'invalid' && e.failure.issues.some((i) => i.path === 'viewId')

export default function ExportDialog() {
  const open = usePanel('export')
  const target = useExportTarget()
  // Each opening starts from the defaults, whichever node it was last used on.
  const [turn, setTurn] = useState(0)
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => setPanel('export', o)}
      onOpenChangeComplete={(o) => !o && setTurn((n) => n + 1)}
    >
      <DialogBackdrop className="dialog-backdrop" />
      <DialogContent className="dialog">
        {target ? <ExportForm key={`${target.nodeId}:${turn}`} target={target} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function ExportForm({ target }: { target: ExportTarget }) {
  const { projectId, nodeId, kind } = target
  const id = useId()
  const [format, setFormat] = useState<Format>(kind === 'doc' ? 'docx' : 'xlsx')
  const [tabs, setTabs] = useState<readonly string[]>([])
  const [tab, setTab] = useState('')
  const [currentView, setCurrentView] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<Output<'export.run'> | null>(null)

  useEffect(() => {
    if (kind !== 'sheet') return
    const stop = new AbortController()
    api.call('sheet.read', { projectId, nodeId }, { signal: stop.signal }).then(
      (read) => {
        if ('tabs' in read && read.tabs) setTabs(read.tabs.map((x) => x.name))
      },
      // Without the list the file still comes out, with the first tab.
      () => {},
    )
    return () => stop.abort()
  }, [kind, projectId, nodeId])

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      const run = (viewId?: string) =>
        api.call('export.run', {
          projectId,
          nodeId,
          format,
          ...(kind === 'sheet' && format === 'csv' && tab ? { tab } : {}),
          ...(kind === 'database' && currentView ? { currentView, viewId } : {}),
        })
      const viewId = recallView(nodeId) ?? undefined
      // Someone can have deleted the view last looked at here. The page would show the first one, too.
      const made = await run(viewId).catch((e) => {
        if (viewId !== undefined && viewGone(e)) return run()
        throw e
      })
      download(made)
      if (made.lost.length) setDone(made)
      else {
        setPanel('export', false)
        notify(t.started(made.name), { type: 'success' })
      }
    } catch (e) {
      if (!(e instanceof ApiError)) throw e
      setError(e.code === 'network' ? t.offline : e.failure.message)
    }
    setBusy(false)
  }

  return (
    <>
      <DialogTitle className="dialog-title">{t.title(target.name)}</DialogTitle>
      {done ? (
        <div className="form">
          <DialogDescription role="status">
            {t.started(done.name)}
            {t.leftOut}
          </DialogDescription>
          <ul className="export-lost">
            {done.lost.map((l) => (
              <li key={l.what}>
                {l.what}
                {l.where.length ? <span>{t.where(l.where)}</span> : null}
              </li>
            ))}
          </ul>
          <div className="dialog-actions">
            <button type="button" className="button" onClick={() => download(done)}>
              {t.again}
            </button>
            <DialogClose className="button primary" type="button">
              {t.close}
            </DialogClose>
          </div>
        </div>
      ) : (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault()
            if (!busy) void submit()
          }}
        >
          <fieldset className="choices">
            <legend className="field-label">{t.format}</legend>
            {formats[kind].map((f) => (
              <label key={f} className="choice">
                <input type="radio" name="format" value={f} checked={format === f} onChange={() => setFormat(f)} />
                <span>
                  {t.formats[f].name}
                  <span className="field-hint">
                    {kind === 'database' && f === 'xlsx' ? t.typedHint : t.formats[f].hint}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
          {kind === 'sheet' && format === 'csv' && tabs.length > 1 ? (
            <div className="field">
              <label className="field-label" htmlFor={`${id}-tab`}>
                {t.tab}
              </label>
              <select
                id={`${id}-tab`}
                name="tab"
                className="input select"
                value={tab}
                onChange={(e) => setTab(e.target.value)}
              >
                <option value="">{t.firstTab}</option>
                {tabs.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {kind === 'database' ? (
            <fieldset className="choices">
              <legend className="field-label">{t.rows}</legend>
              {[false, true].map((view) => (
                <label key={String(view)} className="choice">
                  <input
                    type="radio"
                    name="rows"
                    checked={currentView === view}
                    onChange={() => setCurrentView(view)}
                  />
                  <span>{view ? t.currentView : t.everything}</span>
                </label>
              ))}
            </fieldset>
          ) : null}
          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="dialog-actions">
            <DialogClose className="button" type="button">
              {t.cancel}
            </DialogClose>
            <button type="submit" className="button primary" disabled={busy}>
              {busy ? t.making : t.download}
            </button>
          </div>
        </form>
      )}
    </>
  )
}
