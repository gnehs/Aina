import { AinaIcon, Button, Loading } from '@aina/ui'
import { createFileInputController } from '@ui-sdk/react/file-input'
import { Menu, MenuContent, MenuItem, MenuItemIcon, MenuSeparator } from '@ui-sdk/react/menu'
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { folderProblem, nameProblem } from '../../../../server/src/core/filename'
import { contentUrl } from '../../api/address'
import '../../styles/files.css'
import { canSeeHistory, isReadOnly, type Project } from '../../domain'
import { notify } from '../../state/feedback'
import {
  type AppFolder,
  baseOf,
  beginEdit,
  type Edit,
  type FileInfo,
  inFolder,
  joinPath,
  type Library,
  library,
  offerAgain,
  parentOf,
  setNewFolders,
  useLibrary,
  useNewFolders,
} from '../../state/files'
import { importable, openImport } from '../../state/imports'
import { closeFile, type FilesRoute, filesRoute, navigate, openFile, useRoute } from '../../state/router'
import { addUploads, type Picked } from '../../state/uploads'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { DetailsPanel, useDetails } from '../main/Details'
import { EmptyHero } from '../main/EmptyHero'
import { Stranded } from '../main/Stranded'
import { leaveDetails, openHistory } from '../overlays'
import { type Merge, MergeDialog, MoveDialog, TagDialog, whatOf } from './dialogs'
import { carriesFiles, readDrop, readPicked } from './drop'
import { type FileActions, FileDetails } from './FileDetails'
import { FileList, noSelection, type Renaming, type Selection } from './FileList'
import { fileMenu } from './fileMenu'
import { Preview } from './Preview'
import { reveal, useReveal } from './reveal'
import {
  allFolders,
  fileKey,
  filesIn,
  folderKey,
  isFiltered,
  noFilter,
  type Row,
  rowsOf,
  type Sort,
  type SortKey,
  tagsOf,
} from './rows'
import { SelectionBar, Toolbar } from './Toolbar'

export default function FilesPage() {
  const route = useRoute()
  const project = useWorkspace((s) =>
    route.name === 'files' ? s.projects.find((p) => p.id === route.projectId) : null,
  )
  return project && route.name === 'files' ? <LibraryPage key={project.id} project={project} route={route} /> : null
}

function LibraryPage({ project, route }: { project: Project; route: FilesRoute }) {
  const state = useLibrary(project.id, route.trash)
  if (state.status === 'missing') {
    return (
      <div className="main-scroll">
        <EmptyHero title={text.main.notFound} body={text.main.notFoundBody} />
      </div>
    )
  }
  if (state.status !== 'ready') {
    return (
      <div className="main-scroll">
        <div className="files-wait">
          {state.status === 'failed' ? (
            <p role="status">{text.main.loadFailed}</p>
          ) : (
            <Loading of="list" count={8}>
              {text.main.loading}
            </Loading>
          )}
        </div>
      </div>
    )
  }
  return <Files project={project} route={route} state={state} />
}

type Ready = Extract<Library, { status: 'ready' }>
/** An edit begins when its box or dialog opens: what it is checked against is what the person saw then. */
type Asking = { readonly kind: 'move' | 'tags'; readonly rows: readonly Row[]; readonly edit: Edit }

const focusList = () => document.querySelector<HTMLElement>('.files-grid')?.focus({ preventScroll: true })

/** A name as the server will store it. */
const typedName = (raw: string) => raw.normalize('NFC').trim()

function Files({ project, route, state }: { project: Project; route: FilesRoute; state: Ready }) {
  const { folder, trash } = route
  const { files, appFolders } = state
  const apps = useMemo(() => new Map(appFolders.map((a) => [a.folder, a])), [appFolders])
  const readOnly = isReadOnly(project)
  const newFolders = useNewFolders(project.id)
  const [filter, setFilter] = useState(noFilter)
  const [sort, setSort] = useState<Sort>({ key: 'name', descending: false })
  const [asking, setAsking] = useState<Asking | null>(null)
  const [merge, setMerge] = useState<Merge | null>(null)
  const [renaming, setRenaming] = useState<(Renaming & { readonly edit: Edit }) | null>(null)
  const details = useDetails()
  /** The file whose versions the menu asked for, until the details have shown them. */
  const [versionsOf, setVersionsOf] = useState<string | null>(null)
  const [picker] = useState(createFileInputController)
  const guest = useWorkspace((s) => s.guest)

  const flat = trash || isFiltered(filter)
  const rows = useMemo(
    () => rowsOf(files, newFolders, folder, filter, sort, flat),
    [files, newFolders, folder, filter, sort, flat],
  )
  const tags = useMemo(() => tagsOf(files), [files])

  // What is selected belongs to the place on screen: another folder starts with nothing selected.
  const place = `${folder}?${trash}`
  const [held, setHeld] = useState<{ place: string; selection: Selection }>({ place, selection: noSelection })
  const picked = held.place === place ? held.selection : noSelection
  const select = (next: Selection) => setHeld({ place, selection: next })
  const selected = useMemo(() => rows.filter((r) => picked.keys.has(r.key)), [rows, picked])
  // A row that a search hides is not selected: nothing counts it or acts on it.
  const selection = useMemo(() => ({ ...picked, keys: new Set(selected.map((r) => r.key)) }), [picked, selected])

  const startRename = (key: string, draft?: string, edit = beginEdit(project.id)) => setRenaming({ key, draft, edit })
  const ask = (kind: Asking['kind'], rows: readonly Row[]) => setAsking({ kind, rows, edit: beginEdit(project.id) })
  /** Opens the name again from a message, wherever in Aina the person is by then. */
  const renameAgain = (where: string, key: string) => (draft: string) => {
    navigate(filesRoute(project.id, where))
    reveal({ projectId: project.id, key, draft })
  }

  const wanted = useReveal()
  // biome-ignore lint/correctness/useExhaustiveDependencies: the functions are new each time and say nothing
  useEffect(() => {
    if (wanted?.projectId !== project.id) return
    const at = rows.findIndex((r) => r.key === wanted.key)
    if (at < 0 && isFiltered(filter)) return setFilter(noFilter)
    reveal(null)
    if (at < 0) return
    select({ keys: new Set([wanted.key]), active: wanted.key, anchor: at })
    if (wanted.draft !== undefined) startRename(wanted.key, wanted.draft)
  }, [wanted, rows, filter, project.id])

  const lost = renaming !== null && !rows.some((r) => r.key === renaming.key)
  useEffect(() => {
    if (!lost) return
    setRenaming(null)
    notify(text.toast.notFound, { type: 'error', description: text.toast.notFoundBody })
  }, [lost])

  const upload = (picked: readonly Picked[]) => {
    if (picked.length) addUploads(project.id, picked)
    else notify(text.files.upload.nothing)
  }
  const drop = useFileDrop(trash ? null : folder, readOnly, upload)

  const open = (row: Row) => {
    if (row.kind === 'folder') {
      setFilter(noFilter)
      navigate(filesRoute(project.id, row.path))
    } else if (!trash) openFile(route, row.file.id)
  }

  const actions: FileActions = {
    preview: open,
    rename: (row) => leaveDetails(() => startRename(row.key)),
    move: (rows) => leaveDetails(() => ask('move', rows)),
    remove: (rows) => {
      const inside = filesIn(rows, files)
      const paths = rows.flatMap((r) => (r.kind === 'folder' ? [r.path] : []))
      select(noSelection)
      void library.remove(beginEdit(project.id), inside, paths)
    },
    restore: (rows) => {
      select(noSelection)
      void library.restore(beginEdit(project.id, true), filesIn(rows, files))
    },
  }

  const holdsFiles = (path: string) => files.some((f) => inFolder(f.folder, path))
  /** Runs `go`, after asking when it would put one folder's files in with those of another. */
  const merging = (from: string, to: string, go: () => void, stay: () => void) => {
    // An app's own folder does not become part of another; the server says so, and there is nothing to agree to.
    const apart = apps.has(from)
    if (from === to || apart || !holdsFiles(from) || !holdsFiles(to)) return go()
    setMerge({ from: baseOf(from), to, onAnswer: (agreed) => (agreed ? go() : stay()) })
  }

  const rename = (row: Row, typed: string | null) => {
    if (!renaming) return
    const { edit } = renaming
    setRenaming(null)
    if (typed === null) return
    const name = typedName(typed)
    if (row.kind === 'file') return library.rename(edit, row.file, name, renameAgain(row.file.folder, row.key))
    const parent = parentOf(row.path)
    const to = joinPath(parent, name)
    const only = (key: string): Selection => ({ keys: new Set([key]), active: key, anchor: 0 })
    const go = async () => {
      select(only(folderKey(to)))
      if (await library.moveFolder(edit, row.path, to, renameAgain(parent, row.key))) return
      setHeld((h) => (h.selection.active === folderKey(to) ? { ...h, selection: only(row.key) } : h))
    }
    merging(
      row.path,
      to,
      () => void go(),
      () => startRename(row.key, name, edit),
    )
  }

  /** The server's own rules, before anything is sent. A file's upload would quietly get another folder name. */
  const refuseName = (row: Row, typed: string, leaving: boolean) => {
    const name = typedName(typed)
    const parent = row.kind === 'folder' ? parentOf(row.path) : row.file.folder
    const problem = nameProblem(name) ?? (row.kind === 'folder' ? folderProblem(joinPath(parent, name)) : null)
    if (problem === null) return false
    if (leaving) offerAgain(name, renameAgain(parent, row.key))(text.toast.invalid, problem)
    else notify(text.toast.invalid, { type: 'error', description: problem })
    return true
  }

  const move = (to: string) => {
    if (!asking) return
    const { edit, rows } = asking
    setAsking(null)
    const paths = rows.flatMap((r) => (r.kind === 'folder' ? [r.path] : []))
    const go = () =>
      void library.move(
        edit,
        rows.flatMap((r) => (r.kind === 'file' ? [r.file] : [])),
        paths,
        to,
      )
    // Each folder that would become part of another is asked about, and one no stops them all.
    const askFrom = (i: number) => {
      const from = paths[i]
      if (from === undefined) return go()
      merging(
        from,
        joinPath(to, baseOf(from)),
        () => askFrom(i + 1),
        () => undefined,
      )
    }
    askFrom(0)
  }

  const newFolder = () => {
    const taken = new Set(rows.map((r) => r.name))
    let name: string = text.files.newFolderName
    for (let n = 2; taken.has(name); n++) name = `${text.files.newFolderName} ${n}`
    const path = joinPath(folder, name)
    setFilter(noFilter)
    setNewFolders(project.id, (all) => [...all, path])
    select({ keys: new Set([folderKey(path)]), active: folderKey(path), anchor: 0 })
    startRename(folderKey(path))
  }

  const onKey = (e: KeyboardEvent) => {
    const [only] = selected
    if (e.key === 'Escape' && selected.length) select({ ...selection, keys: new Set() })
    else if (e.key === 'F2' && only && selected.length === 1 && !readOnly && !trash) startRename(only.key)
    else if ((e.key === 'Delete' || e.key === 'Backspace') && selected.length) {
      if (!readOnly && !trash) actions.remove(selected)
    } else if (e.key === 'Backspace' && !e.metaKey && folder) navigate(filesRoute(project.id, parentOf(folder)))
    else return
    e.preventDefault()
  }

  const menuRows = (key: string | undefined) => {
    const own = key === undefined || selection.keys.has(key) ? undefined : rows.find((r) => r.key === key)
    return own ? [own] : selected
  }
  const act = (value: string) => {
    const targets = menuRows(fileMenu.getPayload())
    const [only] = targets
    if (!only) return
    const app = only.kind === 'folder' ? apps.get(only.path) : undefined
    if (value === 'open') open(only)
    else if (value === 'app' && app) navigate({ name: 'node', projectId: project.id, nodeId: app.nodeId })
    else if (value === 'download' && only.kind === 'file')
      save(`${contentUrl(project.id, only.file.id, only.file.version)}?download`)
    else if (value === 'rename') startRename(only.key)
    else if (value === 'move' || value === 'tags') ask(value, targets)
    else if (value === 'details' || value === 'versions') {
      select({ keys: new Set(targets.map((r) => r.key)), active: only.key, anchor: rows.indexOf(only) })
      setVersionsOf(value === 'versions' && only.kind === 'file' ? only.file.id : null)
      details.setOpen(true)
    } else if (value === 'history' && only.kind === 'file')
      openHistory({ projectId: project.id, nodeId: null, file: { id: only.file.id, name: only.name } })
    else if (value === 'import' && only.kind === 'file') {
      const target = { kind: 'new', place: { parentId: null } } as const
      openImport({ projectId: project.id, target, file: only.file, origin: 'library' })
    } else if (value === 'delete') actions.remove(targets)
    else if (value === 'restore') actions.restore(targets)
  }

  const shown = route.fileId === null ? null : (files.find((f) => f.id === route.fileId) ?? null)
  const siblings = rows.flatMap((r) => (r.kind === 'file' ? [r.file] : []))
  const at = shown ? siblings.findIndex((f) => f.id === shown.id) : -1
  const step = (by: 1 | -1) => {
    const next = siblings[(at + by + siblings.length) % siblings.length]
    if (!next) return
    openFile(route, next.id)
    select({ keys: new Set([fileKey(next.id)]), active: fileKey(next.id), anchor: 0 })
  }
  const nothing = !rows.length && !isFiltered(filter)
  const many = selected.length > 1 || (selected.length === 1 && matchMedia('(pointer: coarse)').matches)

  return (
    <>
      <div className="files" ref={drop.ref}>
        <Stranded />
        {many ? (
          <SelectionBar
            count={selected.length}
            trash={trash}
            readOnly={readOnly}
            onMove={() => ask('move', selected)}
            onTag={() => ask('tags', selected)}
            onDelete={() => actions.remove(selected)}
            onRestore={() => actions.restore(selected)}
            onClear={() => select({ ...selection, keys: new Set() })}
          />
        ) : null}
        <Toolbar
          filter={filter}
          sort={sort}
          tags={tags}
          readOnly={readOnly}
          trash={trash}
          empty={nothing}
          picker={picker}
          onFilter={setFilter}
          onSort={setSort}
          onPick={(list) => upload(readPicked(list, folder))}
          onNewFolder={newFolder}
          onTrash={(on) => navigate(filesRoute(project.id, '', { trash: on }))}
        />
        <p className="visually-hidden" role="status">
          {isFiltered(filter) ? text.files.found(rows.length) : ''}
        </p>
        {state.total > files.length ? (
          <p className="files-notice">{text.files.cut(files.length, state.total)}</p>
        ) : null}
        {rows.length ? (
          <FileList
            rows={rows}
            apps={apps}
            selection={selection}
            sort={sort}
            readOnly={readOnly}
            trash={trash}
            flat={flat}
            renaming={renaming}
            dropFolder={drop.over}
            onSelect={select}
            onSort={(key: SortKey) =>
              setSort((s) => ({
                key,
                descending: s.key === key ? !s.descending : key === 'updatedAt' || key === 'size',
              }))
            }
            onOpen={open}
            onRename={rename}
            onRefuseName={refuseName}
            onKey={onKey}
          />
        ) : (
          <Empty
            trash={trash}
            filtered={isFiltered(filter)}
            folder={folder}
            readOnly={readOnly}
            onUpload={picker.open}
            onClear={() => setFilter(noFilter)}
          />
        )}
        {drop.over !== null ? (
          <div className="files-drop" aria-hidden="true">
            <p>
              <AinaIcon name="upload" />
              {text.files.upload.dropHere(baseOf(drop.over))}
            </p>
          </div>
        ) : null}
      </div>
      {guest ? null : (
        <DetailsPanel>
          <FileDetails
            project={project}
            rows={selected}
            files={files}
            known={tags}
            usage={state.usage}
            apps={apps}
            readOnly={readOnly}
            trash={trash}
            actions={actions}
            versionsOf={versionsOf}
            onVersionsShown={() => setVersionsOf(null)}
          />
        </DetailsPanel>
      )}
      <RowActions
        apps={apps}
        rowsOf={menuRows}
        readOnly={readOnly}
        trash={trash}
        details={!guest}
        history={canSeeHistory(project)}
        onAction={act}
      />
      <Preview
        projectId={project.id}
        file={shown}
        missing={route.fileId !== null && !shown}
        onStep={at >= 0 && siblings.length > 1 ? step : null}
        onClose={() => closeFile(route)}
      />
      <MoveDialog
        rows={asking?.kind === 'move' ? asking.rows : null}
        folder={folder}
        folders={allFolders(files, newFolders)}
        onMove={move}
        onClose={() => setAsking(null)}
      />
      <MergeDialog merge={merge} onClose={() => setMerge(null)} />
      <TagDialog
        projectId={project.id}
        what={asking ? whatOf(asking.rows) : ''}
        files={asking?.kind === 'tags' ? filesIn(currentRows(asking.rows, files), files) : []}
        known={tags}
        open={asking?.kind === 'tags'}
        onClose={() => setAsking(null)}
      />
    </>
  )
}

/** The rows a dialog opened with, with their files as they are now: tags change while it is open. */
const currentRows = (rows: readonly Row[], files: readonly FileInfo[]): Row[] =>
  rows.flatMap((r): Row[] => {
    if (r.kind === 'folder') return [r]
    const file = files.find((f) => f.id === r.file.id)
    return file ? [{ ...r, name: file.name, file }] : []
  })

/** A download by address, for places that are not a link. */
function save(url: string) {
  const a = document.createElement('a')
  a.href = url
  a.download = ''
  a.click()
}

/** What there is not, and the one thing to do about it. */
function Empty({
  trash,
  filtered,
  folder,
  readOnly,
  onUpload,
  onClear,
}: {
  trash: boolean
  filtered: boolean
  folder: string
  readOnly: boolean
  onUpload: () => void
  onClear: () => void
}) {
  const t = text.files
  return (
    <div className="files-empty">
      <h2>{filtered ? t.found(0) : trash ? t.emptyTrash : folder ? t.emptyFolder : t.empty}</h2>
      {filtered ? (
        <Button onClick={onClear}>{t.clearFilter}</Button>
      ) : trash || readOnly ? null : (
        <Button variant="primary" onClick={onUpload}>
          {t.upload.here}
        </Button>
      )}
    </div>
  )
}

function RowActions({
  apps,
  rowsOf,
  readOnly,
  trash,
  details,
  history,
  onAction,
}: {
  apps: ReadonlyMap<string, AppFolder>
  rowsOf: (key: string | undefined) => readonly Row[]
  readOnly: boolean
  details: boolean
  history: boolean
  trash: boolean
  onAction: (value: string) => void
}) {
  const item = (value: string, label: string, icon: ReactNode, more?: { shortcut?: string; destructive?: boolean }) => (
    <MenuItem key={value} value={value} className="aina-menu-item" destructive={more?.destructive ?? false}>
      <MenuItemIcon className="aina-menu-icon">{icon}</MenuItemIcon>
      {label}
      {more?.shortcut ? <kbd className="menu-shortcut">{more.shortcut}</kbd> : null}
    </MenuItem>
  )
  return (
    <Menu
      controller={fileMenu}
      onAction={onAction}
      onOpenChangeComplete={(open) => {
        // Closed by a press elsewhere, or before it had the focus: the keys still belong to the list.
        const at = document.activeElement
        if (!open && (at === document.body || at?.closest('.files-cell-more'))) focusList()
      }}
    >
      <MenuContent<string> className="aina-menu" align="start" sideOffset={4} finalFocus=".files-grid">
        {(state) => {
          const rows = rowsOf(state.payload)
          const only = rows.length === 1 ? rows[0] : undefined
          return (
            <>
              {trash || !only ? null : only.kind === 'folder' ? (
                <>
                  {item('open', text.files.open, <AinaIcon name="folder-open" />)}
                  {apps.has(only.path) ? item('app', text.files.openApp, <AinaIcon name="window-frame" />) : null}
                </>
              ) : (
                <>
                  {item('open', text.files.preview, <AinaIcon name="eye" />)}
                  {item('download', text.files.download, <AinaIcon name="download" />)}
                </>
              )}
              {readOnly ? null : trash ? (
                item('restore', text.files.restore, <AinaIcon name="undo-left-round" />)
              ) : (
                <>
                  {only ? item('rename', text.files.rename, <AinaIcon name="pen" />, { shortcut: 'F2' }) : null}
                  {item('move', text.files.move, <AinaIcon name="move-to-folder" />)}
                  {item('tags', text.files.tags, <AinaIcon name="tag" />)}
                </>
              )}
              {!readOnly && !trash && only?.kind === 'file' && importable(only.name)
                ? item('import', text.imports.fromLibrary, <AinaIcon name="import" />)
                : null}
              {details && only?.kind === 'file' && !trash
                ? item('versions', text.files.versions, <AinaIcon name="layers" />)
                : null}
              {history && only?.kind === 'file' && !trash
                ? item('history', text.history.title, <AinaIcon name="history" />)
                : null}
              {details ? item('details', text.files.details, <AinaIcon name="info-circle" />) : null}
              {readOnly || trash ? null : (
                <>
                  <MenuSeparator className="aina-menu-separator" />
                  {item('delete', text.files.delete, <AinaIcon name="trash-bin-trash" />, {
                    shortcut: 'Del',
                    destructive: true,
                  })}
                </>
              )}
            </>
          )
        }}
      </MenuContent>
    </Menu>
  )
}

/** The sidebar's tree takes what is let go on one of its rows: the file is imported where it lands. */
const onTreeRow = (e: DragEvent) => !!(e.target as Element | null)?.closest?.('[data-row-key]')

/**
 * Files dragged anywhere over the window while the library is open. A folder's row under the pointer takes
 * the drop itself. Where nothing may be added the drop is still caught: the browser would otherwise leave
 * Aina to open the file, and running uploads with it.
 */
function useFileDrop(folder: string | null, readOnly: boolean, onDrop: (picked: Picked[]) => void) {
  const ref = useRef<HTMLDivElement>(null)
  const [over, setOver] = useState<string | null>(null)
  const latest = useRef(onDrop)
  latest.current = onDrop
  const target = readOnly ? null : folder

  useEffect(() => {
    const folderAt = (e: DragEvent) => {
      const row = (e.target as Element | null)?.closest?.<HTMLElement>('[data-folder]')
      return row && ref.current?.contains(row) ? (row.dataset.folder ?? target) : target
    }
    const onOver = (e: DragEvent) => {
      if (!carriesFiles(e)) return
      if (onTreeRow(e)) return setOver(null)
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = target === null ? 'none' : 'copy'
      setOver(folderAt(e))
    }
    // Leaving one element for another fires too; only leaving the window has nowhere it goes to.
    const onLeave = (e: DragEvent) => {
      if (e.relatedTarget === null) setOver(null)
    }
    const onDropped = (e: DragEvent) => {
      if (!carriesFiles(e) || !e.dataTransfer) return
      setOver(null)
      if (onTreeRow(e)) return
      e.preventDefault()
      const to = folderAt(e)
      if (to !== null) void readDrop(e.dataTransfer, to).then((picked) => latest.current(picked))
    }
    window.addEventListener('dragover', onOver)
    window.addEventListener('dragleave', onLeave)
    window.addEventListener('drop', onDropped)
    return () => {
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('dragleave', onLeave)
      window.removeEventListener('drop', onDropped)
      setOver(null)
    }
  }, [target])

  return { ref, over }
}
