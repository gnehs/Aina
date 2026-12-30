import { AinaIcon, Button, IconButton } from '@aina/ui'
import { noAutofill } from '@aina/ui/no-autofill'
/** Cells that hold rows of a table or files of the library: showing them, and choosing them. */
import { isComposing } from '@ui-sdk/core'
import { Command, CommandInput, CommandItem, CommandList } from '@ui-sdk/react/command'
import { type ComponentProps, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react'
import { familyOf } from '../../../../../server/src/core/filetype'
import {
  type CellValue,
  type Column,
  fold,
  idsOf,
  isBlank,
  limits,
  type Ref,
  refOf,
  sameValue,
} from '../../../../../server/src/kinds/database/model'
import { contentUrl } from '../../../api/address'
import { api } from '../../../api/client'
import type { NodeId, ProjectId } from '../../../domain'
import { notify } from '../../../state/feedback'
import { type FileInfo, useLibrary } from '../../../state/files'
import { useWorkspace, workspace } from '../../../state/workspace'
import { text } from '../../../text'
import { FileIcon } from '../../files/fileIcon'
import { type EditorProps, useEditing } from './editing'

const t = text.database.links
/** What an `img` can show: what a browser draws, and HEIC, which the server makes a WebP of (decision 80). */
const drawable = /^image\/(png|jpeg|gif|webp|avif|bmp|x-icon|heic)$/
export const isPicture = (r: Ref | undefined) => r?.file !== undefined && !r.file.gone && drawable.test(r.file.mime)

export const pictureUrl = (projectId: ProjectId, r: Ref) =>
  `${contentUrl(projectId, r.id, r.file?.version ?? 1)}?size=small`

/** A file's small picture, or `otherwise` when it cannot be shown. */
export function Pictured({ src, otherwise, ...rest }: ComponentProps<'img'> & { src: string; otherwise: ReactNode }) {
  const [failed, setFailed] = useState<string | null>(null)
  if (failed === src) return otherwise
  return (
    <img {...rest} src={src} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(src)} />
  )
}

export const refOfFile = (f: FileInfo): Ref => ({
  id: f.id,
  name: f.name,
  file: { folder: f.folder, version: f.version, mime: f.mime, size: f.size, gone: f.deletedAt !== null },
})

/** Whether a cell that has so many files takes these too. Where it does not, it says so. */
export function hasRoom(has: number, more: number): boolean {
  if (has + more <= limits.links) return true
  notify(t.full, { type: 'warning', description: t.fullUpload(has, more) })
  return false
}

/** The rows a cell links to that are there. The ids of the others are kept, and not shown. */
const presentRefs = (value: CellValue | null | undefined, column: Column): Ref[] =>
  idsOf(value ?? []).flatMap((id) => refOf(column, id) ?? [])
const missingFile = (id: string): Ref => ({
  id,
  name: t.fileGone,
  file: { folder: '', version: 1, mime: '', size: 0, gone: true },
})
/** Files, one that nothing is known of any more included: that it is gone is worth seeing. */
export const filesIn = (value: CellValue | null | undefined, column: Column): Ref[] =>
  idsOf(value ?? []).map((id) => refOf(column, id) ?? missingFile(id))

/** A cell shows this many: tens of thousands of rows can link to one, and there is no seeing them side by side. */
const CHIPS = 20

export function RowChips({ value, column }: { value: CellValue | undefined; column: Column }) {
  const guest = useWorkspace((s) => s.guest)
  // Someone with a link is not told which rows have something here, so every one of them says it.
  if (guest && column.to === null) return <span className="db-unseen">{t.noAccess}</span>
  if (value === undefined) return null
  if (column.to === null) return <span className="db-unseen">{t.unseen}</span>
  if (isBlank(value, column)) return null
  const refs = presentRefs(value, column)
  return (
    <span className="db-chips">
      {refs.length > CHIPS ? <span className="db-chip-count">{t.count(refs.length)}</span> : null}
      {refs.slice(0, CHIPS).map((r) => (
        <span key={r.id} className="db-chip db-row-chip">
          {r.name || text.database.untitled}
        </span>
      ))}
    </span>
  )
}

export function FileThumb({ projectId, file, size = 24 }: { projectId: ProjectId; file: Ref; size?: number }) {
  const icon = <FileIcon family={familyOf(file.file?.mime ?? '')} size={size > 30 ? 20 : 16} />
  return isPicture(file) ? (
    <Pictured className="db-thumb" src={pictureUrl(projectId, file)} width={size} height={size} otherwise={icon} />
  ) : (
    icon
  )
}

export function FileChips({
  projectId,
  value,
  column,
}: {
  projectId: ProjectId
  value: CellValue | undefined
  column: Column
}) {
  const files = filesIn(value, column)
  if (files.length === 0) return null
  return (
    <span className="db-chips db-files">
      {files.map((f) => (
        <span
          key={f.id}
          className="db-file"
          data-file={f.id}
          data-gone={f.file?.gone ? '' : undefined}
          data-picture={isPicture(f) ? '' : undefined}
          title={f.name}
        >
          <FileThumb projectId={projectId} file={f} />
          <span className="db-file-name">{f.name}</span>
          {f.file?.gone ? <span className="visually-hidden">{t.deleted}</span> : null}
        </span>
      ))}
    </span>
  )
}

/** The list at the top of a panel: what the cell holds now, each with where it leads and a way to take it out. */
function Held({ items }: { items: readonly { ref: Ref; body: ReactNode; onRemove?: (() => void) | undefined }[] }) {
  return items.length ? (
    <ul className="db-held">
      {items.map(({ ref, body, onRemove }) => (
        <li key={ref.id}>
          {body}
          {onRemove ? (
            <IconButton label={text.database.edit.removeOption(ref.name || text.database.untitled)} onClick={onRemove}>
              <AinaIcon name="close" />
            </IconButton>
          ) : null}
        </li>
      ))}
    </ul>
  ) : null
}

const rowLink = (projectId: ProjectId, column: Column, r: Ref) => (
  <button
    type="button"
    className="db-goto"
    onClick={() => column.to && workspace.jumpTo(projectId, column.to.node as NodeId, r.id, column.target)}
  >
    <span className="db-goto-name">{r.name || text.database.untitled}</span>
    <AinaIcon name="arrow-right-up" />
    <span className="visually-hidden">{t.goTo(column.to?.label ?? '')}</span>
  </button>
)

/** Rows listed when the panel opens, and with each press for more. */
const LISTED = 100
const MORE = 500

/** The rows a cell links to, for someone who cannot change them here, and where they can be changed. */
export function LinkedRows({
  projectId,
  column,
  value,
}: {
  projectId: ProjectId
  column: Column
  value: CellValue | null
}) {
  const rows = presentRefs(value, column)
  const [shown, setShown] = useState(LISTED)
  const panel = useRef<HTMLDivElement>(null)
  // The button went down with the list, or away: on to the first of what it brought.
  useEffect(() => {
    if (shown === LISTED) return
    panel.current?.querySelector<HTMLElement>(`.db-held > li:nth-child(${shown - MORE + 1}) button`)?.focus()
  }, [shown])
  return (
    <div className="db-panel" data-editor="" ref={panel}>
      {column.to === null ? <p className="db-note">{t.unseenWhy}</p> : null}
      {column.to !== null && rows.length === 0 ? <p className="db-note">{t.none}</p> : null}
      <Held items={rows.slice(0, shown).map((r) => ({ ref: r, body: rowLink(projectId, column, r) }))} />
      {rows.length > shown ? (
        <div className="db-held-more">
          <p className="db-note">{t.showing(shown, rows.length)}</p>
          <Button small onClick={() => setShown(shown + MORE)}>
            {t.showMore}
          </Button>
        </div>
      ) : null}
      {column.inverseOf ? (
        <p className="db-note">{t.changeThere(column.to?.label ?? '', column.inverseOf.name)}</p>
      ) : null}
    </div>
  )
}

type Candidate = Ref & { readonly hint: string }
const SEARCH_MS = 150

/** Rows of the target that match, as the server finds them: the other table may be large, and is not open here. */
function useCandidates(projectId: ProjectId, { to, target: table }: Column, query: string) {
  const nodeId = to?.node
  const [found, setFound] = useState<{ rows: readonly Candidate[]; total: number } | 'failed' | null>(null)
  useEffect(() => {
    if (!nodeId || !table) return
    let stale = false
    const timer = setTimeout(
      () => {
        api.call('database.linkable', { projectId, nodeId, table, query }).then(
          (r) => (stale ? undefined : setFound(r)),
          () => (stale ? undefined : setFound('failed')),
        )
      },
      query ? SEARCH_MS : 0,
    )
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [projectId, nodeId, table, query])
  return found
}

/** What picking several has in common: the picks, and saving them when the panel closes. */
function usePicks(props: EditorProps, shown: (id: string) => boolean) {
  const before = props.value === null ? [] : idsOf(props.value)
  const [picked, setPicked] = useState<readonly string[]>(before)
  const latest = useRef(picked)
  // One that is not shown was not decided on: it stays unless everything else that was there is taken out.
  const result = () => (latest.current.length ? latest.current : null)
  const editing = useEditing(props, {
    touched: () => !sameValue(result(), props.value),
    entered: () => ({ value: result() }),
  })
  const set = (next: readonly string[]) => {
    if (next.length > limits.links && next.length > latest.current.length) {
      return notify(t.full, { type: 'warning', description: t.fullRow })
    }
    latest.current = next
    setPicked(next)
  }
  return {
    ...editing,
    picked,
    visible: picked.filter(shown),
    toggle: (id: string) => set(picked.includes(id) ? picked.filter((x) => x !== id) : [...latest.current, id]),
    add: (ids: readonly string[]) => set([...new Set([...latest.current, ...ids])]),
  }
}

/** Escape means never mind and Tab goes on to the next cell, as in every other editor. */
function PickPanel({
  cancel,
  finish,
  children,
}: Pick<ReturnType<typeof useEditing>, 'cancel' | 'finish'> & { children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys belong to whatever in it has the focus
    <div
      className="db-panel db-choice"
      data-editor=""
      onKeyDownCapture={(e) => {
        if (e.key !== 'Escape' || isComposing(e)) return
        e.preventDefault()
        e.stopPropagation()
        cancel()
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Tab' || isComposing(e) || !(e.target as HTMLElement).matches('input[role="combobox"]')) return
        e.preventDefault()
        finish(e.shiftKey ? 'previous' : 'next', true)
      }}
    >
      {children}
    </div>
  )
}

export function RelationPanel(
  props: EditorProps & { projectId: ProjectId; onPick: (columnId: string, refs: readonly Ref[]) => void },
) {
  const { column, projectId, onPick } = props
  const [query, setQuery] = useState('')
  const found = useCandidates(projectId, column, query.trim())
  const { cancel, finish, picked, toggle, visible } = usePicks(props, (id) => refOf(column, id) !== undefined)
  const rows = found && found !== 'failed' ? found.rows : []
  const more = found && found !== 'failed' ? found.total - found.rows.length : 0
  const pick = (id: string) => {
    const row = rows.find((r) => r.id === id)
    if (row) onPick(column.id, [{ id: row.id, name: row.name }])
    toggle(id)
  }
  const label = t.searchIn(column.to?.label ?? '')
  return (
    <PickPanel cancel={cancel} finish={finish}>
      <Held
        items={visible.flatMap((id) => {
          const ref = refOf(column, id)
          return ref ? [{ ref, body: rowLink(projectId, column, ref), onRemove: () => toggle(id) }] : []
        })}
      />
      <Command query={query} onQueryChange={setQuery} filter={false} onAction={pick}>
        <CommandInput className="aina-input" {...noAutofill} aria-label={label} placeholder={label} maxLength={100} />
        <CommandList className="db-options" aria-label={column.name}>
          {rows.map((r) => (
            <CommandItem key={r.id} value={r.id} label={r.name || text.database.untitled} className="db-option">
              <span className="db-option-text">
                <span className="db-option-name">{r.name || text.database.untitled}</span>
                {r.hint ? <span className="db-option-hint">{r.hint}</span> : null}
              </span>
              <Picked on={picked.includes(r.id)} />
            </CommandItem>
          ))}
        </CommandList>
        <p className="db-choice-empty" role="status">
          {found === 'failed'
            ? t.searchFailed
            : found && rows.length === 0
              ? query.trim()
                ? t.noRow
                : t.noRows(column.to?.label ?? '')
              : more > 0
                ? t.more(more)
                : ''}
        </p>
      </Command>
    </PickPanel>
  )
}

const Picked = ({ on }: { on: boolean }) =>
  on ? (
    <>
      <AinaIcon name="check" className="db-option-on" />
      <span className="visually-hidden">{text.database.checked}</span>
    </>
  ) : null

/** Files a list shows at once; typing narrows it down. */
const SHOWN = 50

export function FilePanel(
  props: EditorProps & {
    projectId: ProjectId
    onPick: (columnId: string, refs: readonly Ref[]) => void
    onUpload: (files: readonly File[]) => void
    onPreview: (files: readonly Ref[], at: string) => void
  },
) {
  const { column, projectId, onPick, onUpload, onPreview } = props
  const [query, setQuery] = useState('')
  const library = useLibrary(projectId)
  const input = useId()
  const { cancel, finish, picked, toggle } = usePicks(props, () => true)
  const files = library.status === 'ready' ? library.files : null
  const matching = useMemo(() => {
    const words = fold(query).split(/\s+/).filter(Boolean)
    const newest = (files ?? []).toSorted((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
    return newest.filter((f) => words.every((w) => fold(`${f.folder}/${f.name}`).includes(w)))
  }, [files, query])
  const held = filesIn(picked, column)
  const pick = (id: string) => {
    const file = files?.find((f) => f.id === id)
    if (file) onPick(column.id, [refOfFile(file)])
    toggle(id)
  }
  return (
    <PickPanel cancel={cancel} finish={finish}>
      <Held
        items={held.map((ref) => ({
          ref,
          body: <FileLine projectId={projectId} file={ref} onOpen={() => onPreview(held, ref.id)} />,
          onRemove: () => toggle(ref.id),
        }))}
      />
      <label className="aina-button db-upload" htmlFor={input}>
        <AinaIcon name="upload" />
        {t.upload}
      </label>
      <input
        id={input}
        className="visually-hidden"
        type="file"
        multiple
        onChange={(e) => {
          const chosen = [...(e.currentTarget.files ?? [])]
          e.currentTarget.value = ''
          if (chosen.length === 0) return
          finish('stay', true)
          onUpload(chosen)
        }}
      />
      <Command query={query} onQueryChange={setQuery} filter={false} onAction={pick}>
        <CommandInput
          className="aina-input"
          {...noAutofill}
          aria-label={t.searchFiles}
          placeholder={t.searchFiles}
          maxLength={100}
        />
        <CommandList className="db-options" aria-label={column.name}>
          {matching.slice(0, SHOWN).map((f) => (
            <CommandItem key={f.id} value={f.id} label={f.name} className="db-option">
              <FileThumb projectId={projectId} file={refOfFile(f)} />
              <span className="db-option-text">
                <span className="db-option-name">{f.name}</span>
                {f.folder ? <span className="db-option-hint">{f.folder}</span> : null}
              </span>
              <Picked on={picked.includes(f.id)} />
            </CommandItem>
          ))}
        </CommandList>
        <p className="db-choice-empty" role="status">
          {library.status === 'failed' || library.status === 'missing'
            ? t.searchFailed
            : files && matching.length === 0
              ? files.length
                ? t.noFile
                : t.noFiles
              : matching.length > SHOWN
                ? t.more(matching.length - SHOWN)
                : ''}
        </p>
      </Command>
    </PickPanel>
  )
}

function FileLine({ projectId, file, onOpen }: { projectId: ProjectId; file: Ref; onOpen: () => void }) {
  return file.file?.gone ? (
    <span className="db-goto" data-gone="">
      <FileThumb projectId={projectId} file={file} />
      <span className="db-goto-name">{file.name}</span>
      <span className="db-gone-label">{t.deleted}</span>
    </span>
  ) : (
    <button type="button" className="db-goto" onClick={onOpen}>
      <FileThumb projectId={projectId} file={file} />
      <span className="db-goto-name">{file.name}</span>
      <span className="visually-hidden">{t.preview}</span>
    </button>
  )
}

/** The files of a cell, for someone who may only look. */
export function HeldFiles({
  projectId,
  column,
  value,
  onPreview,
}: {
  projectId: ProjectId
  column: Column
  value: CellValue | null
  onPreview: (files: readonly Ref[], at: string) => void
}) {
  const files = filesIn(value, column)
  return (
    <div className="db-panel" data-editor="">
      <Held
        items={files.map((ref) => ({
          ref,
          body: <FileLine projectId={projectId} file={ref} onOpen={() => onPreview(files, ref.id)} />,
        }))}
      />
    </div>
  )
}
