import { isComposing } from '@ui-sdk/core'
import { DialogClose, DialogDescription, DialogTitle } from '@ui-sdk/react/dialog'
import { useId, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { Input, Output } from '../../api/contract'
import type { NodeId } from '../../domain'
import { notify } from '../../state/feedback'
import { closeImport, type ImportRequest, type Place } from '../../state/imports'
import { navigate } from '../../state/router'
import { workspace } from '../../state/workspace'
import { text } from '../../text'
import { setPanel, setPinned } from '../overlays'
import { type ColumnDraft, DatabasePreview, nameProblemOf } from './DatabasePreview'
import { DocPreview } from './DocPreview'
import { LostList } from './LostList'
import { EncodingSelect, TableSelects, Working } from './parts'
import { SheetPreview } from './SheetPreview'
import { reasonOf, usePreview } from './usePreview'

const t = text.imports

type Asked = Input<'import.preview'>
type Kind = NonNullable<Asked['as']>
type Encoding = NonNullable<Asked['encoding']>
type TableChoice = { tab?: string; headerRow?: number | null; columns?: readonly ColumnDraft[] }
type Preview = Output<'import.preview'>

/** The table as the server takes it, or undefined while nothing was changed. */
function tableOf({ tab, headerRow, columns }: TableChoice): Asked['table'] {
  if (tab === undefined && headerRow === undefined && !columns) return undefined
  return {
    ...(tab === undefined ? {} : { tab }),
    ...(headerRow === undefined ? {} : { headerRow }),
    ...(columns
      ? { columns: columns.filter((c) => c.include).map(({ source, name, type }) => ({ source, name, type })) }
      : {}),
  }
}

/** Where the person opens the details of the node they are now on. */
function showDetails() {
  if (matchMedia('(min-width: 1100px)').matches) setPinned(true)
  else setPanel('details', true)
}

/** A file of the library on its way to becoming a new node: what it will be, and what will be left behind. */
export function NewImport({
  request: { key, projectId, file, origin },
  place,
  onWriting,
}: {
  request: ImportRequest
  place: Place
  onWriting: (writing: boolean) => void
}) {
  const [asked, setAsked] = useState<Kind>()
  const [table, setTable] = useState<TableChoice>({})
  const [encoding, setEncoding] = useState<Encoding>()
  const [title, setTitle] = useState<string | null>(null)
  const [writing, setWriting] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const titleId = useId()

  /** What decides which columns there are: a change in any of these starts them over. */
  const layout = JSON.stringify([asked, table.tab, table.headerRow, encoding])
  const problem = table.columns ? nameProblemOf(table.columns) : null
  const resolved = useRef<Kind | undefined>(undefined)
  const sent = (kind: Kind | undefined) => (kind === 'database' ? tableOf(table) : undefined)
  const preview = usePreview<{ answer: Preview; layout: string }>(
    problem ? null : JSON.stringify([asked, encoding, sent(asked ?? resolved.current)]),
    async (signal) => {
      const input = {
        projectId,
        fileId: file.id,
        as: asked,
        encoding,
        table: sent(asked ?? resolved.current),
      }
      return { answer: await api.call('import.preview', input, { signal }), layout }
    },
  )
  const answer = preview.data?.answer
  resolved.current = answer?.preview.as
  const kind = asked ?? answer?.preview.as
  const shown = answer && answer.preview.as === kind ? answer.preview : undefined
  const fresh = preview.data?.layout === layout

  /** The values of each column of the file, kept so a column left out still shows what is in it. */
  const seen = useRef({ layout: '', values: new Map<number, readonly string[]>() })
  if (shown?.as === 'database' && preview.data) {
    if (seen.current.layout !== preview.data.layout) seen.current = { layout: preview.data.layout, values: new Map() }
    for (const [i, c] of shown.columns.entries()) {
      seen.current.values.set(
        c.source,
        shown.sample.map((row) => row[i] ?? ''),
      )
    }
  }
  const drafts: readonly ColumnDraft[] =
    table.columns ??
    (shown?.as === 'database'
      ? shown.columns.map(({ source, name, type }) => ({ source, name, type, include: true }))
      : [])

  const name = title ?? answer?.title ?? ''
  const ready = !!answer && !!kind && !preview.error && !problem

  const run = async () => {
    if (!ready || writing) return
    setWriting(true)
    onWriting(true)
    setRefused(null)
    try {
      const made = await workspace.importFile(projectId, {
        fileId: file.id,
        as: kind,
        table: sent(kind),
        encoding,
        title: title?.trim() || undefined,
        ...place,
      })
      closeImport(key)
      navigate({ name: 'node', projectId, nodeId: made.nodeId as NodeId })
      notify(t.done(made.title), {
        type: 'success',
        ...(made.lost.length
          ? { description: t.doneLost, action: { label: t.see, onAction: showDetails }, duration: 9000 }
          : {}),
      })
    } catch (error) {
      setRefused(reasonOf(error))
    }
    setWriting(false)
    onWriting(false)
  }

  return (
    <form
      className="import-form"
      onSubmit={(e) => {
        e.preventDefault()
        void run()
      }}
    >
      <header className="import-head">
        <DialogTitle className="dialog-title">{t.title}</DialogTitle>
        <DialogDescription className="import-muted">{t.fileName(file.name)}</DialogDescription>
      </header>

      <div className="import-body">
        {answer ? (
          <div className="import-options">
            <label className="field import-title">
              <span className="field-label" id={titleId}>
                {t.pageTitle}
              </span>
              <input
                className="input"
                aria-labelledby={titleId}
                value={name}
                maxLength={200}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && isComposing(e)) e.preventDefault()
                }}
                onChange={(e) => setTitle(e.currentTarget.value)}
              />
            </label>
            {answer.choices.length > 1 ? (
              <fieldset className="field">
                <legend className="field-label">{t.as}</legend>
                <span className="import-segmented">
                  {answer.choices.map((c) => (
                    <label key={c}>
                      <input type="radio" name="import-as" checked={kind === c} onChange={() => setAsked(c)} />
                      {text.kindName[c]}
                    </label>
                  ))}
                </span>
              </fieldset>
            ) : null}
            {shown && shown.as !== 'sheet' && shown.encoding ? (
              <EncodingSelect
                value={encoding ?? shown.encoding}
                onChange={(next) => {
                  setEncoding(next)
                  setTable(({ tab, headerRow }) => ({ tab, headerRow }))
                }}
              />
            ) : null}
            {shown?.as === 'database' ? (
              <TableSelects
                tabs={shown.tabs}
                tab={table.tab ?? shown.tab}
                headerRow={table.headerRow !== undefined ? table.headerRow : shown.headerRow}
                onTab={(tab) => setTable({ tab })}
                onHeaderRow={(headerRow) => setTable({ tab: table.tab ?? shown.tab, headerRow })}
              />
            ) : null}
          </div>
        ) : null}

        {preview.busy ? <Working label={answer ? t.updating : t.reading} /> : null}
        {(refused ?? preview.error ?? problem) ? (
          <p className="callout warning import-problem" role="alert">
            {refused ?? preview.error ?? problem}
            {preview.retry && !problem ? (
              <button type="button" className="button small" onClick={preview.again}>
                {t.retry}
              </button>
            ) : null}
          </p>
        ) : null}

        {shown && !preview.error ? (
          <div className="import-preview" aria-busy={preview.busy || undefined}>
            {shown.as === 'sheet' ? (
              <SheetPreview tabs={shown.tabs} />
            ) : shown.as === 'database' ? (
              <DatabasePreview
                columns={drafts}
                values={seen.current.values}
                total={shown.total}
                rows={shown.sample.length}
                disabled={!fresh || writing}
                onChange={(columns) =>
                  setTable((now) => ({
                    tab: now.tab ?? shown.tab,
                    headerRow: now.headerRow !== undefined ? now.headerRow : shown.headerRow,
                    columns,
                  }))
                }
              />
            ) : (
              <DocPreview blocks={shown.blocks} pictures={shown.pictures} sample={shown.sample} />
            )}
            {answer?.lost.length ? (
              <section className="import-section">
                <h3>{t.lost(answer.lost.length)}</h3>
                <LostList lost={answer.lost} />
              </section>
            ) : null}
          </div>
        ) : null}
      </div>

      <footer className="import-foot">
        {writing ? <Working label={t.importing} /> : null}
        <DialogClose className="button" disabled={writing}>
          {t.cancel}
        </DialogClose>
        {origin === 'upload' ? (
          <button
            type="button"
            className="button"
            disabled={writing}
            onClick={() => {
              closeImport(key)
              notify(t.kept(file.name))
            }}
          >
            {t.keepOnly}
          </button>
        ) : null}
        <button type="submit" className="button primary" disabled={!ready || writing}>
          {t.submit}
        </button>
      </footer>
    </form>
  )
}
