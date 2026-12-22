import { Menu, MenuContent, MenuItem, MenuItemIcon, MenuSeparator } from '@ui-sdk/react/menu'
import {
  Download,
  Eye,
  FolderInput,
  FolderOpen,
  type LucideIcon,
  PanelRight,
  Pencil,
  RotateCcw,
  Tag,
  Trash2,
  Upload,
} from 'lucide-react'
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react'
import '../../styles/files.css'
import { isReadOnly, type Project } from '../../domain'
import { notify } from '../../state/feedback'
import {
  baseOf,
  contentUrl,
  type FileInfo,
  joinPath,
  type Library,
  library,
  parentOf,
  setNewFolders,
  useLibrary,
  useNewFolders,
} from '../../state/files'
import { closeFile, type FilesRoute, filesRoute, navigate, openFile, useRoute } from '../../state/router'
import { addUploads, type Picked } from '../../state/uploads'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { DetailsPanel, useDetails } from '../main/Details'
import { EmptyHero } from '../main/EmptyHero'
import { Stranded } from '../main/Stranded'
import { leaveDetails } from '../overlays'
import { MoveDialog, TagDialog, whatOf } from './dialogs'
import { carriesFiles, readDrop, readPicked } from './drop'
import { type FileActions, FileDetails } from './FileDetails'
import { FileList, noSelection, type Selection } from './FileList'
import { fileMenu } from './fileMenu'
import { Preview } from './Preview'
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
        <p className={`page muted ${state.status === 'loading' ? 'late' : ''}`} role="status">
          {state.status === 'failed' ? text.main.loadFailed : text.main.loading}
        </p>
      </div>
    )
  }
  return <Files project={project} route={route} state={state} />
}

type Ready = Extract<Library, { status: 'ready' }>
type Asking = { readonly kind: 'move' | 'tags'; readonly rows: readonly Row[] }

function Files({ project, route, state }: { project: Project; route: FilesRoute; state: Ready }) {
  const { folder, trash } = route
  const { files } = state
  const readOnly = isReadOnly(project)
  const newFolders = useNewFolders(project.id)
  const [filter, setFilter] = useState(noFilter)
  const [sort, setSort] = useState<Sort>({ key: 'name', descending: false })
  const [asking, setAsking] = useState<Asking | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const details = useDetails()

  const flat = trash || isFiltered(filter)
  const rows = useMemo(
    () => rowsOf(files, newFolders, folder, filter, sort, flat),
    [files, newFolders, folder, filter, sort, flat],
  )
  const tags = useMemo(() => tagsOf(files), [files])

  // What is selected belongs to the place on screen: another folder starts with nothing selected.
  const place = `${folder}?${trash}`
  const [held, setHeld] = useState<{ place: string; selection: Selection }>({ place, selection: noSelection })
  const selection = held.place === place ? held.selection : noSelection
  const select = (next: Selection) => setHeld({ place, selection: next })
  const selected = useMemo(() => rows.filter((r) => selection.keys.has(r.key)), [rows, selection])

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
    rename: (row) => leaveDetails(() => setRenaming(row.key)),
    move: (rows) => leaveDetails(() => setAsking({ kind: 'move', rows })),
    remove: (rows) => {
      const inside = filesIn(rows, files)
      const paths = rows.flatMap((r) => (r.kind === 'folder' ? [r.path] : []))
      setNewFolders(project.id, (all) => all.filter((f) => !paths.some((p) => f === p || f.startsWith(`${p}/`))))
      select(noSelection)
      void library.remove(project.id, inside)
    },
    restore: (rows) => {
      select(noSelection)
      void library.restore(project.id, filesIn(rows, files))
    },
  }

  const rename = (row: Row, name: string | null) => {
    setRenaming(null)
    if (name === null) return
    if (row.kind === 'file') return library.rename(project.id, row.file, name)
    const to = joinPath(parentOf(row.path), name.trim())
    select({ keys: new Set([folderKey(to)]), active: folderKey(to), anchor: 0 })
    void library.moveFolder(project.id, row.path, to)
  }

  const newFolder = () => {
    const taken = new Set(rows.map((r) => r.name))
    let name: string = text.files.newFolderName
    for (let n = 2; taken.has(name); n++) name = `${text.files.newFolderName} ${n}`
    const path = joinPath(folder, name)
    setFilter(noFilter)
    setNewFolders(project.id, (all) => [...all, path])
    select({ keys: new Set([folderKey(path)]), active: folderKey(path), anchor: 0 })
    setRenaming(folderKey(path))
  }

  const onKey = (e: KeyboardEvent) => {
    const [only] = selected
    if (e.key === 'Escape' && selected.length) select({ ...selection, keys: new Set() })
    else if (e.key === 'F2' && only && selected.length === 1 && !readOnly && !trash) setRenaming(only.key)
    else if (e.key === 'Backspace' && !e.metaKey && folder) navigate(filesRoute(project.id, parentOf(folder)))
    else if ((e.key === 'Delete' || e.key === 'Backspace') && selected.length && !readOnly && !trash)
      actions.remove(selected)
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
    if (value === 'open') open(only)
    else if (value === 'download' && only.kind === 'file')
      save(`${contentUrl(project.id, only.file.id, only.file.version)}?download`)
    else if (value === 'rename') setRenaming(only.key)
    else if (value === 'move' || value === 'tags') setAsking({ kind: value, rows: targets })
    else if (value === 'details') {
      select({ keys: new Set(targets.map((r) => r.key)), active: only.key, anchor: rows.indexOf(only) })
      details.setOpen(true)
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
            onMove={() => setAsking({ kind: 'move', rows: selected })}
            onTag={() => setAsking({ kind: 'tags', rows: selected })}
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
            onKey={onKey}
          />
        ) : (
          <Empty trash={trash} filtered={isFiltered(filter)} folder={folder} readOnly={readOnly} />
        )}
        {drop.over !== null ? (
          <div className="files-drop" aria-hidden="true">
            <p>
              <Upload size={18} strokeWidth={1.75} aria-hidden="true" />
              <strong>{text.files.upload.dropHere(baseOf(drop.over))}</strong>
              <span>{text.files.upload.dropHint}</span>
            </p>
          </div>
        ) : null}
      </div>
      <DetailsPanel>
        <FileDetails
          project={project}
          rows={selected}
          files={files}
          known={tags}
          usage={state.usage}
          readOnly={readOnly}
          trash={trash}
          actions={actions}
        />
      </DetailsPanel>
      <RowActions rowsOf={menuRows} readOnly={readOnly} trash={trash} onAction={act} />
      <Preview
        projectId={project.id}
        file={shown}
        missing={route.fileId !== null && !shown}
        onStep={at >= 0 && siblings.length > 1 ? step : null}
        onClose={() => closeFile(route)}
      />
      <MoveDialog
        projectId={project.id}
        rows={asking?.kind === 'move' ? asking.rows : null}
        folder={folder}
        folders={allFolders(files, newFolders)}
        onClose={() => setAsking(null)}
      />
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

function Empty({
  trash,
  filtered,
  folder,
  readOnly,
}: {
  trash: boolean
  filtered: boolean
  folder: string
  readOnly: boolean
}) {
  const t = text.files
  const [title, body] = filtered
    ? [t.found(0), t.foundHint]
    : trash
      ? [t.emptyTrash, '']
      : folder
        ? [t.emptyFolder, readOnly ? '' : t.emptyFolderBody]
        : readOnly
          ? [t.emptyReadOnly, '']
          : [t.empty, t.emptyBody]
  return (
    <div className="files-empty">
      <span className="empty-icon">
        {trash ? (
          <Trash2 size={24} strokeWidth={1.75} aria-hidden="true" />
        ) : (
          <FolderOpen size={24} strokeWidth={1.75} aria-hidden="true" />
        )}
      </span>
      <h2>{title}</h2>
      {body ? <p>{body}</p> : null}
    </div>
  )
}

function RowActions({
  rowsOf,
  readOnly,
  trash,
  onAction,
}: {
  rowsOf: (key: string | undefined) => readonly Row[]
  readOnly: boolean
  trash: boolean
  onAction: (value: string) => void
}) {
  const item = (
    value: string,
    label: string,
    Icon: LucideIcon,
    more?: { shortcut?: string; destructive?: boolean },
  ) => (
    <MenuItem key={value} value={value} className="menu-item" destructive={more?.destructive ?? false}>
      <MenuItemIcon className="menu-icon">
        <Icon size={16} strokeWidth={1.75} />
      </MenuItemIcon>
      {label}
      {more?.shortcut ? <kbd className="menu-shortcut">{more.shortcut}</kbd> : null}
    </MenuItem>
  )
  return (
    <Menu controller={fileMenu} onAction={onAction}>
      <MenuContent<string> className="menu" align="start" sideOffset={4}>
        {(state) => {
          const rows = rowsOf(state.payload)
          const only = rows.length === 1 ? rows[0] : undefined
          return (
            <>
              {trash || !only ? null : only.kind === 'folder' ? (
                item('open', text.files.open, FolderOpen)
              ) : (
                <>
                  {item('open', text.files.preview, Eye)}
                  {item('download', text.files.download, Download)}
                </>
              )}
              {readOnly ? null : trash ? (
                item('restore', text.files.restore, RotateCcw)
              ) : (
                <>
                  {only ? item('rename', text.files.rename, Pencil, { shortcut: 'F2' }) : null}
                  {item('move', text.files.move, FolderInput)}
                  {item('tags', text.files.tags, Tag)}
                </>
              )}
              {item('details', text.files.details, PanelRight)}
              {readOnly || trash ? null : (
                <>
                  <MenuSeparator className="menu-separator" />
                  {item('delete', text.files.delete, Trash2, { shortcut: 'Del', destructive: true })}
                </>
              )}
            </>
          )
        }}
      </MenuContent>
    </Menu>
  )
}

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
      e.preventDefault()
      setOver(null)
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
