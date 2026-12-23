import { Button, Dialog, DialogClose, Field, Form, Inline, RadioGroup, Select } from '@aina/ui'
import { useEffect, useState } from 'react'
import { ApiError, api } from '../api/client'
import type { Output } from '../api/contract'
import { notify } from '../state/feedback'
import { recallTable, recallView } from '../state/lastView'
import { text } from '../text'
import { type ExportTarget, setPanel, useExportTarget, usePanel } from './overlays'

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
      onClosed={() => setTurn((n) => n + 1)}
      title={target ? t.title(target.name) : ''}
    >
      {target ? <ExportForm key={`${target.nodeId}:${turn}`} target={target} /> : null}
    </Dialog>
  )
}

type Made = Output<'export.run'> & { readonly url: string }

function ExportForm({ target }: { target: ExportTarget }) {
  const { projectId, nodeId, kind } = target
  const [format, setFormat] = useState<Format>(kind === 'doc' ? 'docx' : 'xlsx')
  const [tabs, setTabs] = useState<readonly string[]>([])
  const [tab, setTab] = useState('')
  const [tables, setTables] = useState<Output<'database.table_names'>['tables']>([])
  /** Of a database: '' is all of it. */
  const [table, setTable] = useState('')
  const [currentView, setCurrentView] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<Made | null>(null)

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

  useEffect(() => {
    if (kind !== 'database') return
    const stop = new AbortController()
    api.call('database.table_names', { projectId, nodeId }, { signal: stop.signal }).then(
      (read) => setTables(read.tables),
      // Without the list all of it still comes out.
      () => {},
    )
    return () => stop.abort()
  }, [kind, projectId, nodeId])

  // A CSV file holds one table, and a view is of one: unless it is said, that is the one last looked at.
  const recalled = tables.find((x) => x.id === recallTable(nodeId)) ?? tables[0]
  const one = tables.length === 1 ? tables[0]?.id : table || (format === 'csv' ? recalled?.id : undefined)

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      const run = async (viewId?: string): Promise<Made> => {
        const answer = await api.call('export.run', {
          projectId,
          nodeId,
          format,
          ...(kind === 'sheet' && format === 'csv' && tab ? { tab } : {}),
          ...(one ? { table: one } : {}),
          ...(one && currentView ? { currentView, viewId } : {}),
        })
        // The address is left out only when a shell command was asked for in its place.
        const { url } = answer
        if (url === undefined) throw new Error('export.run: no address')
        return { ...answer, url }
      }
      const viewId = (one && recallView(one)) || undefined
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

  if (done)
    return (
      <div className="aina-form">
        <p role="status">
          {t.started(done.name)}
          {t.leftOut}
        </p>
        <ul className="export-lost">
          {done.lost.map((l) => (
            <li key={l.what}>
              {l.what}
              {l.where.length ? <span>{t.where(l.where)}</span> : null}
            </li>
          ))}
        </ul>
        <Inline end>
          <Button onClick={() => download(done)}>{t.again}</Button>
          <DialogClose variant="primary">{t.close}</DialogClose>
        </Inline>
      </div>
    )
  return (
    <Form onSubmit={submit}>
      <RadioGroup
        label={t.format}
        name="format"
        value={format}
        onChange={setFormat}
        options={formats[kind].map((f) => ({
          value: f,
          label: t.formats[f].name,
          hint: kind === 'database' && f === 'xlsx' ? t.typedHint : t.formats[f].hint,
        }))}
      />
      {kind === 'sheet' && format === 'csv' && tabs.length > 1 ? (
        <Field label={t.tab}>
          <Select name="tab" value={tab} onChange={(e) => setTab(e.currentTarget.value)}>
            <option value="">{t.firstTab}</option>
            {tabs.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {tables.length > 1 ? (
        <Field label={t.table}>
          <Select name="table" value={one ?? ''} onChange={(e) => setTable(e.currentTarget.value)}>
            {format === 'csv' ? null : <option value="">{t.allTables(tables.length)}</option>}
            {tables.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {kind === 'database' && one ? (
        <RadioGroup
          label={t.rows}
          name="rows"
          value={currentView ? 'view' : 'all'}
          onChange={(v) => setCurrentView(v === 'view')}
          options={[
            { value: 'all', label: t.everything },
            { value: 'view', label: t.currentView },
          ]}
        />
      ) : null}
      {error ? (
        <p className="aina-error" role="alert">
          {error}
        </p>
      ) : null}
      <Inline end>
        <DialogClose>{t.cancel}</DialogClose>
        <Button type="submit" variant="primary" busy={busy}>
          {busy ? t.making : t.download}
        </Button>
      </Inline>
    </Form>
  )
}
