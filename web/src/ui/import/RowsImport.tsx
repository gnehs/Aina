import { Button } from '@aina/ui'
import { DialogClose, DialogDescription, DialogTitle } from '@ui-sdk/react/dialog'
import { type ReactNode, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { limits } from '../../../../server/src/kinds/database/model'
import { api } from '../../api/client'
import type { Input, Output } from '../../api/contract'
import type { NodeId } from '../../domain'
import { failureOf, notify } from '../../state/feedback'
import { closeImport, type ImportRequest, type ImportTarget } from '../../state/imports'
import { recallTable } from '../../state/lastView'
import { navigate } from '../../state/router'
import { nodeById, workspace } from '../../state/workspace'
import { text } from '../../text'
import { sessionFor } from '../kinds/database/sessions'
import { type TableInfo, useTables } from '../kinds/database/tables'
import { LostList } from './LostList'
import { NewImport } from './NewImport'
import { EncodingSelect, TableSelects, Working } from './parts'
import { reasonOf, usePreview } from './usePreview'

const t = text.imports

type Encoding = NonNullable<Input<'import.preview_rows'>['encoding']>
type Place = { tab?: string; headerRow?: number | null }
/** Which column of the table each column of the file (by its number) goes into; '' is none. */
type Mapping = Readonly<Record<number, string>>
type Plan = Output<'import.preview_rows'>

const same = (a: string, b: string) =>
  a.normalize('NFKC').trim().toLowerCase() === b.normalize('NFKC').trim().toLowerCase()

const NEW = 'new'

/** A file into a database that exists: more rows for one of its tables, or tables of their own. */
export function IntoDatabase({
  request,
  target: { nodeId, tableId },
  onWriting,
}: {
  request: ImportRequest
  target: Extract<ImportTarget, { kind: 'rows' }>
  onWriting: (writing: boolean) => void
}) {
  const tables = useTables(request.projectId, nodeId)
  const [chosen, setChosen] = useState<string>()
  const list = tables.status === 'ready' ? tables.list : []
  const find = (id: string | null | undefined) => list.find((x) => x.id === id)
  const table = chosen === NEW ? undefined : (find(chosen) ?? find(tableId ?? recallTable(nodeId)) ?? list[0])
  const title = nodeById(nodeId)?.title ?? ''
  if (tables.status !== 'ready') {
    return (
      <div className="import-form">
        <header className="import-head">
          <DialogTitle className="aina-dialog-title">{t.rowsTitle(title)}</DialogTitle>
          <DialogDescription className="import-muted">{t.fileName(request.file.name)}</DialogDescription>
        </header>
        <div className="import-body">
          {tables.status === 'loading' ? (
            <Working label={t.reading} />
          ) : (
            <p className="callout warning import-problem" role="alert">
              {tables.status === 'missing' ? text.database.gone : text.database.loadFailed}
            </p>
          )}
        </div>
        <footer className="import-foot">
          <DialogClose className="aina-button">{t.cancel}</DialogClose>
        </footer>
      </div>
    )
  }
  const choice = (
    <label className="aina-field">
      <span className="aina-label">{t.destination}</span>
      <select
        className="aina-input aina-select"
        value={table?.id ?? NEW}
        onChange={(e) => setChosen(e.currentTarget.value)}
      >
        {list.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
        {list.length < limits.tables ? <option value={NEW}>{t.newTables}</option> : null}
      </select>
    </label>
  )
  return table ? (
    <RowsImport key={table.id} {...{ request, nodeId, table, title, choice, onWriting }} />
  ) : (
    <NewImport request={request} into={{ nodeId, title, choice }} onWriting={onWriting} />
  )
}

/** Rows of a file into a table that exists: which column goes where, and whether rows are matched. */
function RowsImport({
  request: { key, projectId, file },
  nodeId,
  table,
  title,
  choice,
  onWriting,
}: {
  request: ImportRequest
  nodeId: NodeId
  table: TableInfo
  title: string
  choice: ReactNode
  onWriting: (writing: boolean) => void
}) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: another name is not another table
  const session = useMemo(() => sessionFor(projectId, nodeId, table), [projectId, nodeId, table.id])
  useEffect(() => {
    if (session.ready) void session.sync()
    else void session.load()
  }, [session])
  const database = useSyncExternalStore(session.subscribe, session.snapshot)

  const [place, setPlace] = useState<Place>({})
  const [encoding, setEncoding] = useState<Encoding>()
  const [chosen, setChosen] = useState<Mapping | null>(null)
  const [matching, setMatching] = useState(false)
  const [matchName, setMatchName] = useState<string>()
  const [writing, setWriting] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const [again, setAgain] = useState(false)

  const at = {
    projectId,
    fileId: file.id,
    encoding,
    table: place.tab === undefined && place.headerRow === undefined ? undefined : place,
  }
  const layout = JSON.stringify(at)
  // The file's own columns come from the preview of a new database: the one for rows needs a mapping first.
  const source = usePreview(layout, async (signal) => ({
    layout,
    answer: await api.call('import.preview', { ...at, into: 'database' }, { signal }),
  }))
  const head = source.data?.answer.preview.as === 'database' ? source.data.answer.preview : undefined
  const fresh = source.data?.layout === layout && !source.error

  const mapping: Mapping = useMemo(
    () =>
      chosen ??
      Object.fromEntries(
        (head?.columns ?? []).map((c) => [c.source, database.columns.find((d) => same(d.name, c.name))?.name ?? '']),
      ),
    [chosen, head, database.columns],
  )
  const pairs = (head?.columns ?? []).flatMap((c) =>
    mapping[c.source] ? [{ source: c.source, column: mapping[c.source] as string }] : [],
  )
  const candidates = pairs.flatMap((p) => {
    const column = database.columns.find((c) => c.name === p.column)
    return column && column.type !== 'bool' ? [column.name] : []
  })
  const match = matching ? (candidates.find((c) => c === matchName) ?? candidates[0] ?? null) : null

  const input = { ...at, nodeId, intoTable: table.id, mapping: pairs, match }
  const plan = usePreview<{ asked: string; answer: Plan }>(
    fresh && database.phase === 'ready' && pairs.length ? JSON.stringify(input) : null,
    async (signal) => ({
      asked: JSON.stringify(input),
      answer: await api.call('import.preview_rows', input, { signal }),
    }),
  )
  const counts = plan.data?.asked === JSON.stringify(input) && !plan.error ? plan.data.answer : null

  /** Columns of the file change with the sheet, the header row and the encoding, and so does the mapping. */
  const relay = (next: Place) => {
    setChosen(null)
    setPlace(next)
  }

  const run = async () => {
    if (!counts || writing) return
    setWriting(true)
    onWriting(true)
    setRefused(null)
    setAgain(false)
    try {
      const { value } = await api.commit('import.rows', { ...input, basis: counts.basis })
      workspace.contentChanged()
      void session.sync()
      closeImport(key)
      navigate({ name: 'node', projectId, nodeId, tableId: table.id })
      notify(t.rowsDone, { type: 'success', description: t.counts(value.added, value.updated, value.unchanged) })
    } catch (error) {
      if (failureOf(error).code === 'conflict') {
        setAgain(true)
        plan.again()
      } else setRefused(reasonOf(error))
    }
    setWriting(false)
    onWriting(false)
  }

  const gone = database.phase === 'missing' || database.phase === 'failed'
  const problem = refused ?? source.error ?? plan.error ?? (gone ? text.database.loadFailed : null)

  return (
    <form
      className="import-form"
      onSubmit={(e) => {
        e.preventDefault()
        void run()
      }}
    >
      <header className="import-head">
        <DialogTitle className="aina-dialog-title">{t.rowsTitle(title)}</DialogTitle>
        <DialogDescription className="import-muted">{t.fileName(file.name)}</DialogDescription>
      </header>

      <div className="import-body">
        <div className="import-options">
          {choice}
          {head ? (
            <>
              {head.encoding ? (
                <EncodingSelect
                  value={encoding ?? head.encoding}
                  onChange={(next) => {
                    setChosen(null)
                    setEncoding(next)
                  }}
                />
              ) : null}
              <TableSelects
                tabs={head.tabs}
                tab={place.tab ?? head.tab}
                headerRow={place.headerRow !== undefined ? place.headerRow : head.headerRow}
                onTab={(tab) => relay({ tab })}
                onHeaderRow={(headerRow) => relay({ tab: place.tab ?? head.tab, headerRow })}
              />
            </>
          ) : null}
        </div>

        {source.busy || database.phase === 'loading' ? <Working label={head ? t.updating : t.reading} /> : null}
        {problem ? (
          <p className="callout warning import-problem" role="alert">
            {problem}
            {source.retry || plan.retry ? (
              <Button small onClick={() => (source.retry ? source.again() : plan.again())}>
                {t.retry}
              </Button>
            ) : null}
          </p>
        ) : null}

        {head && database.phase === 'ready' && !source.error ? (
          <>
            <fieldset className="import-section import-mapping" disabled={!fresh || writing}>
              <legend>{t.columns}</legend>
              <ul>
                {head.columns.map((c, i) => (
                  <li key={c.source}>
                    <span className="import-from">
                      <span className="import-from-name">{c.name}</span>
                      <span className="import-muted">
                        {head.sample
                          .map((row) => row[i])
                          .filter(Boolean)
                          .slice(0, 3)
                          .join('、')}
                      </span>
                    </span>
                    <select
                      className="aina-input aina-select"
                      aria-label={t.fileColumn(c.name)}
                      value={mapping[c.source] ?? ''}
                      onChange={(e) => setChosen({ ...mapping, [c.source]: e.currentTarget.value })}
                    >
                      <option value="">{t.noColumn}</option>
                      {database.columns.map((d) => (
                        <option
                          key={d.id}
                          value={d.name}
                          disabled={pairs.some((p) => p.column === d.name && p.source !== c.source)}
                        >
                          {d.name}（{text.database.types[d.type]}）
                        </option>
                      ))}
                    </select>
                  </li>
                ))}
              </ul>
            </fieldset>

            <fieldset className="import-section" disabled={writing}>
              <legend>{t.mode}</legend>
              <label className="import-radio">
                <input type="radio" name="import-mode" checked={!matching} onChange={() => setMatching(false)} />
                {t.append}
              </label>
              <label className="import-radio">
                <input type="radio" name="import-mode" checked={matching} onChange={() => setMatching(true)} />
                {t.match}
              </label>
              {matching ? (
                candidates.length ? (
                  <>
                    <label className="aina-field import-match">
                      <span className="aina-label">{t.matchColumn}</span>
                      <select
                        className="aina-input aina-select"
                        value={match ?? ''}
                        onChange={(e) => setMatchName(e.currentTarget.value)}
                      >
                        {candidates.map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <p className="dialog-reassure">{t.matchHint}</p>
                  </>
                ) : (
                  <p className="aina-error">{t.matchNone}</p>
                )
              ) : null}
            </fieldset>

            {counts?.lost.length ? (
              <section className="import-section">
                <h3>{t.lost(counts.lost.length)}</h3>
                <LostList lost={counts.lost} />
              </section>
            ) : null}
          </>
        ) : null}
      </div>

      <footer className="import-foot">
        <p className="import-counts" role="status">
          {writing
            ? t.importing
            : counts && (!matching || match)
              ? t.counts(counts.added, counts.updated, counts.unchanged)
              : plan.busy
                ? t.updating
                : head && !pairs.length
                  ? t.noMapping
                  : ''}
        </p>
        {again ? (
          <p className="aina-error" role="alert">
            {t.changed}
          </p>
        ) : null}
        <DialogClose className="aina-button" disabled={writing}>
          {t.cancel}
        </DialogClose>
        <Button type="submit" variant="primary" disabled={!counts || writing || (matching && !match)}>
          {t.submit}
        </Button>
      </footer>
    </form>
  )
}
