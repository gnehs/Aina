import { isComposing } from '@ui-sdk/core'
import { DialogClose, DialogDescription, DialogTitle } from '@ui-sdk/react/dialog'
import { type ReactNode, useId, useRef, useState } from 'react'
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
/** What the person changed about how one worksheet is read. */
type TableChoice = { headerRow?: number | null; columns?: readonly ColumnDraft[] }
type Preview = Output<'import.preview'>

/** A worksheet as the server takes it. */
function tableOf(tab: string, { headerRow, columns }: TableChoice = {}): NonNullable<Asked['table']> {
  return {
    tab,
    ...(headerRow === undefined ? {} : { headerRow }),
    ...(columns
      ? { columns: columns.filter((c) => c.include).map(({ source, name, type }) => ({ source, name, type })) }
      : {}),
  }
}

/** What a file with no worksheets, such as CSV, has in place of a name for its one table. */
const FIRST = ''

/** Where the person opens the details of the node they are now on. */
function showDetails() {
  if (matchMedia('(min-width: 1100px)').matches) setPinned(true)
  else setPanel('details', true)
}

/**
 * A file of the library on its way to becoming a new node, or new tables of a database: what it will be,
 * and what will be left behind.
 */
export function NewImport({
  request: { key, projectId, file, origin },
  into,
  onWriting,
}: {
  request: ImportRequest
  /** `choice`: where else in the database it could go. */
  into: { readonly place: Place } | { readonly nodeId: NodeId; readonly title: string; readonly choice: ReactNode }
  onWriting: (writing: boolean) => void
}) {
  const added = 'nodeId' in into ? into : null
  const [asked, setAsked] = useState<Kind | undefined>(added ? 'database' : undefined)
  /** The worksheet on screen, and by worksheet what was changed. */
  const [viewed, setViewed] = useState<string>()
  const [changed, setChanged] = useState<Readonly<Record<string, TableChoice>>>({})
  const [picked, setPicked] = useState<Readonly<Record<string, boolean>>>({})
  const [encoding, setEncoding] = useState<Encoding>()
  const [title, setTitle] = useState<string | null>(null)
  const [writing, setWriting] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const titleId = useId()

  const table = changed[viewed ?? FIRST] ?? {}
  const setTable = (tab: string, change: TableChoice) => {
    setViewed(tab)
    setChanged((now) => ({ ...now, [tab]: change }))
  }

  /** What decides which columns there are: a change in any of these starts them over. */
  const layout = JSON.stringify([asked, viewed, table.headerRow, encoding])
  const problem = table.columns ? nameProblemOf(table.columns) : null
  const resolved = useRef<Kind | undefined>(undefined)
  const sent = (kind: Kind | undefined) =>
    kind === 'database' && viewed !== undefined ? tableOf(viewed, table) : undefined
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
  if (shown?.as === 'database') {
    const read = JSON.stringify([shown.encoding, shown.tab, shown.headerRow])
    if (seen.current.layout !== read) seen.current = { layout: read, values: new Map() }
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

  const tabs = shown?.as === 'database' ? shown.tabs : []
  const isPicked = (tab: (typeof tabs)[number]) => picked[tab.name] ?? tab.usual
  const chosen = tabs.filter(isPicked)
  /** Every worksheet that becomes a table. Left out while it is what the server does by itself. */
  const wanted =
    tabs.length > 0 && (Object.keys(changed).length > 0 || Object.keys(picked).length > 0)
      ? chosen.map((x) => tableOf(x.name, changed[x.name]))
      : changed[FIRST] && [tableOf(FIRST, changed[FIRST])]
  const none = tabs.length > 0 && chosen.length === 0 ? t.noTabs : null
  const elsewhere = chosen.find((x) => changed[x.name]?.columns && nameProblemOf(changed[x.name]?.columns ?? []))
  const name = title ?? answer?.title ?? ''
  const ready = !!answer && !!kind && !preview.error && !problem && !none && !elsewhere

  const run = async () => {
    if (!ready || writing) return
    setWriting(true)
    onWriting(true)
    setRefused(null)
    try {
      const what = { fileId: file.id, encoding, tables: kind === 'database' ? wanted : undefined }
      const made = added
        ? await workspace.importTables(projectId, { ...what, nodeId: added.nodeId })
        : await workspace.importFile(projectId, {
            ...what,
            as: kind,
            title: title?.trim() || undefined,
            ...(into as { place: Place }).place,
          })
      closeImport(key)
      const [first] = 'tables' in made ? made.tables : []
      navigate({
        ...{ name: 'node', projectId, nodeId: made.nodeId as NodeId },
        ...(first ? { tableId: first.tableId } : {}),
      })
      notify('tables' in made ? t.tablesDone(made.tables.map((x) => x.table)) : t.done(made.title), {
        type: 'success',
        // Only a new page has these in its details.
        ...(made.lost.length && !added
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
        <DialogTitle className="dialog-title">{added ? t.rowsTitle(added.title) : t.title}</DialogTitle>
        <DialogDescription className="import-muted">{t.fileName(file.name)}</DialogDescription>
      </header>

      <div className="import-body">
        {answer || added ? (
          <div className="import-options">
            {added?.choice}
            {added ? null : (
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
            )}
            {answer && !added && answer.choices.length > 1 ? (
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
                  setChanged({ [FIRST]: { headerRow: table.headerRow } })
                }}
              />
            ) : null}
            {shown?.as === 'database' ? (
              <TableSelects
                tabs={tabs.filter((x) => x.name === (viewed ?? shown.tab))}
                tab={viewed ?? shown.tab}
                headerRow={table.headerRow !== undefined ? table.headerRow : shown.headerRow}
                onTab={setViewed}
                onHeaderRow={(headerRow) => setTable(viewed ?? shown.tab, { headerRow })}
              />
            ) : null}
          </div>
        ) : null}

        {shown?.as === 'database' && tabs.length > 1 ? (
          <fieldset className="import-section import-tabs" disabled={writing}>
            <legend>{t.tabsAsTables}</legend>
            {tabs.map((x) => (
              <span key={x.name} className="import-tab">
                <input
                  type="checkbox"
                  aria-label={t.includeTab(x.name)}
                  checked={isPicked(x)}
                  onChange={(e) => {
                    const { checked } = e.currentTarget
                    setPicked((now) => ({ ...now, [x.name]: checked }))
                    if (checked) setViewed(x.name)
                  }}
                />
                <button
                  type="button"
                  className="button small"
                  aria-pressed={x.name === (viewed ?? shown.tab)}
                  onClick={() => setViewed(x.name)}
                >
                  {x.name}
                </button>
              </span>
            ))}
          </fieldset>
        ) : null}

        {preview.busy ? <Working label={answer ? t.updating : t.reading} /> : null}
        {(refused ?? preview.error ?? problem ?? none ?? (elsewhere ? t.fixTab(elsewhere.name) : null)) ? (
          <p className="callout warning import-problem" role="alert">
            {refused ?? preview.error ?? problem ?? none ?? (elsewhere ? t.fixTab(elsewhere.name) : null)}
            {preview.retry && !problem && !refused ? (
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
                  setTable(viewed ?? shown.tab, {
                    headerRow: table.headerRow !== undefined ? table.headerRow : shown.headerRow,
                    columns,
                  })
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
        {origin === 'upload' && !added ? (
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
