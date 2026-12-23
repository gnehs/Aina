import { Download, Eye, FolderInput, Pencil, RotateCcw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { contentUrl } from '../../api/address'
import { api } from '../../api/client'
import type { Project } from '../../domain'
import { actorName } from '../../state/feedback'
import { type AppFolder, beginEdit, type FileInfo, type FileUsage, type FileVersion, library } from '../../state/files'
import { text } from '../../text'
import { absoluteTime, fileSize, relativeTime } from '../format'
import { Field } from '../main/Details'
import { FileIcon } from './fileIcon'
import { filesIn, type Row } from './rows'
import { TagEditor } from './Tags'

export type FileActions = {
  preview: (row: Row) => void
  rename: (row: Row) => void
  move: (rows: readonly Row[]) => void
  remove: (rows: readonly Row[]) => void
  restore: (rows: readonly Row[]) => void
}

type Props = {
  project: Project
  rows: readonly Row[]
  files: readonly FileInfo[]
  known: readonly string[]
  usage: FileUsage | null
  apps: ReadonlyMap<string, AppFolder>
  readOnly: boolean
  trash: boolean
  actions: FileActions
}

/** The details panel's content: what is selected, or the library itself when nothing is. */
export function FileDetails(props: Props) {
  const { project, rows, files, known, usage, apps, readOnly, trash, actions } = props
  const [draft, setDraft] = useState('')
  const [only] = rows
  if (!only) {
    return (
      <>
        <dl className="details-fields">
          <Field label={text.files.field.contents}>{text.files.count(files.length)}</Field>
          {usage ? (
            <>
              <Field label={text.files.field.usage}>
                {text.files.usageOf(fileSize(usage.usedBytes), fileSize(usage.maxProjectBytes))}
              </Field>
              <Field label={text.files.field.limit}>{text.files.limitOf(fileSize(usage.maxFileBytes))}</Field>
            </>
          ) : null}
        </dl>
        <p className="muted details-hint">{text.files.nothingSelected}</p>
      </>
    )
  }
  const inside = filesIn(rows, files)
  const single = rows.length === 1 && only.kind === 'file' ? only.file : null
  const app = rows.length === 1 && only.kind === 'folder' && !trash ? apps.get(only.path) : undefined
  const total = fileSize(inside.reduce((n, f) => n + f.size, 0))

  return (
    <>
      <div className="file-headline">
        <FileIcon family={rows.length > 1 ? 'other' : only.kind === 'file' ? only.file.family : 'folder'} size={22} />
        <p className="file-headline-name">{rows.length > 1 ? text.files.selected(rows.length) : only.name}</p>
      </div>

      <div className="file-actions">
        {single && !trash ? (
          <>
            <button type="button" className="button small" onClick={() => actions.preview(only)}>
              <Eye size={15} strokeWidth={1.75} aria-hidden="true" />
              {text.files.preview}
            </button>
            <a className="button small" href={`${contentUrl(project.id, single.id, single.version)}?download`} download>
              <Download size={15} strokeWidth={1.75} aria-hidden="true" />
              {text.files.download}
            </a>
          </>
        ) : null}
        {readOnly ? null : trash ? (
          <button type="button" className="button small" onClick={() => actions.restore(rows)}>
            <RotateCcw size={15} strokeWidth={1.75} aria-hidden="true" />
            {text.files.restore}
          </button>
        ) : (
          <>
            {rows.length === 1 ? (
              <button type="button" className="button small" onClick={() => actions.rename(only)}>
                <Pencil size={15} strokeWidth={1.75} aria-hidden="true" />
                {text.files.rename}
              </button>
            ) : null}
            <button type="button" className="button small" onClick={() => actions.move(rows)}>
              <FolderInput size={15} strokeWidth={1.75} aria-hidden="true" />
              {text.files.moveShort}
            </button>
            {inside.length ? (
              <button type="button" className="button small danger" onClick={() => actions.remove(rows)}>
                <Trash2 size={15} strokeWidth={1.75} aria-hidden="true" />
                {text.files.delete}
              </button>
            ) : null}
          </>
        )}
      </div>

      <dl className="details-fields">
        {single ? (
          <Field label={text.files.field.type}>
            {text.files.family[single.family]}
            <span className="muted file-mime">{single.mime}</span>
          </Field>
        ) : (
          <Field label={text.files.field.contents}>{text.files.count(inside.length)}</Field>
        )}
        <Field label={text.files.field.size}>{total}</Field>
        {app ? (
          <Field label={text.files.field.app}>
            {app.title}
            <span className="muted">{text.files.ofAppHint}</span>
          </Field>
        ) : null}
        {single ? (
          <>
            <Field label={text.files.field.folder}>{single.folder || text.files.top}</Field>
            <Field label={trash ? text.files.field.deleted : text.files.field.updated}>
              <When at={(trash && single.deletedAt) || single.updatedAt} />
              {trash || !single.updatedBy ? null : <span className="muted">{actorName(single.updatedBy)}</span>}
            </Field>
          </>
        ) : null}
        {trash || !inside.length ? null : (
          <Field label={text.files.field.tags}>
            <TagEditor
              projectId={project.id}
              files={inside}
              known={known}
              readOnly={readOnly}
              draft={draft}
              onDraft={setDraft}
            />
          </Field>
        )}
      </dl>

      {single && !trash ? <Versions project={project} file={single} readOnly={readOnly} /> : null}
    </>
  )
}

function When({ at }: { at: string }) {
  return (
    <time dateTime={at} title={absoluteTime(at)}>
      {relativeTime(at)}
    </time>
  )
}

function Versions({ project, file, readOnly }: { project: Project; file: FileInfo; readOnly: boolean }) {
  const [versions, setVersions] = useState<readonly FileVersion[] | 'failed' | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new version is a reason to read the list again
  useEffect(() => {
    let live = true
    api.call('files.get', { projectId: project.id, fileId: file.id }).then(
      (r) => live && setVersions(r.versions),
      () => live && setVersions('failed'),
    )
    return () => {
      live = false
    }
  }, [project.id, file.id, file.version])

  return (
    <section className="block" aria-labelledby="file-versions">
      <h3 id="file-versions" className="block-title">
        {text.files.versions}
      </h3>
      {versions === 'failed' ? (
        <p className="muted">{text.files.versionsFailed}</p>
      ) : (
        <ol className="version-list">
          {(versions ?? []).map((v) => (
            <li key={v.version} className="version">
              <span className="version-text">
                <span className="version-name">
                  {text.files.versionName(v.version)}
                  {v.version === file.version ? (
                    <span className="version-current">{text.files.versionCurrent}</span>
                  ) : null}
                </span>
                <span className="muted">
                  {fileSize(v.size)} · <When at={v.at} />
                  {v.by ? ` · ${actorName(v.by)}` : null}
                </span>
              </span>
              <a
                className="icon-button"
                href={`${contentUrl(project.id, file.id, v.version)}?download`}
                download
                aria-label={text.files.versionDownload(v.version)}
              >
                <Download size={16} strokeWidth={1.75} aria-hidden="true" />
              </a>
              {v.version === file.version || readOnly ? null : (
                <button
                  type="button"
                  className="button ghost small"
                  aria-label={text.files.versionRestoreOf(v.version)}
                  onClick={() => void library.restoreVersion(beginEdit(project.id), file, v.version)}
                >
                  {text.files.versionRestore}
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
