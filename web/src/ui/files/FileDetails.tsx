import { AinaIcon, Button, ButtonLink, IconButton, Loading } from '@aina/ui'
import { useEffect, useRef, useState } from 'react'
import { contentUrl } from '../../api/address'
import { api } from '../../api/client'
import type { Project } from '../../domain'
import { actorName } from '../../state/feedback'
import { type AppFolder, beginEdit, type FileInfo, type FileUsage, type FileVersion, library } from '../../state/files'
import { text } from '../../text'
import { absoluteTime, fileSize, relativeTime } from '../format'
import { Field } from '../main/Details'
import { ActorAvatar } from '../parts'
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
  /** The file whose versions were asked for: they come into view once they are read. */
  versionsOf: string | null
  onVersionsShown: () => void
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
        <FileIcon family={rows.length > 1 ? 'other' : only.kind === 'file' ? only.file.family : 'folder'} />
        <p className="file-headline-name">{rows.length > 1 ? text.files.selected(rows.length) : only.name}</p>
      </div>

      <div className="file-actions">
        {single && !trash ? (
          <>
            <Button small onClick={() => actions.preview(only)}>
              <AinaIcon name="eye" />
              {text.files.preview}
            </Button>
            <ButtonLink small href={`${contentUrl(project.id, single.id, single.version)}?download`} download>
              <AinaIcon name="download" />
              {text.files.download}
            </ButtonLink>
          </>
        ) : null}
        {readOnly ? null : trash ? (
          <Button small onClick={() => actions.restore(rows)}>
            <AinaIcon name="undo-left-round" />
            {text.files.restore}
          </Button>
        ) : (
          <div className="file-actions-icons">
            {rows.length === 1 ? (
              <IconButton label={text.files.rename} onClick={() => actions.rename(only)}>
                <AinaIcon name="pen" />
              </IconButton>
            ) : null}
            <IconButton label={text.files.moveShort} onClick={() => actions.move(rows)}>
              <AinaIcon name="move-to-folder" />
            </IconButton>
            {inside.length ? (
              <IconButton label={text.files.delete} onClick={() => actions.remove(rows)}>
                <AinaIcon name="trash-bin-trash" />
              </IconButton>
            ) : null}
          </div>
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
              {trash || !single.updatedBy ? null : (
                <span className="file-by">
                  <ActorAvatar actor={single.updatedBy} />
                  {actorName(single.updatedBy)}
                </span>
              )}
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

      {single && !trash ? (
        <Versions
          key={single.id}
          project={project}
          file={single}
          readOnly={readOnly}
          wanted={props.versionsOf === single.id}
          onShown={props.onVersionsShown}
        />
      ) : null}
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

function Versions({
  project,
  file,
  readOnly,
  wanted,
  onShown,
}: {
  project: Project
  file: FileInfo
  readOnly: boolean
  wanted: boolean
  onShown: () => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: onShown is new each time and says nothing
  useEffect(() => {
    if (!wanted || versions === null) return
    // A drawer takes the focus as it opens; after that it goes on to what was asked for.
    const at = requestAnimationFrame(() => {
      heading.current?.scrollIntoView({ block: 'start' })
      heading.current?.focus({ preventScroll: true })
      onShown()
    })
    return () => cancelAnimationFrame(at)
  }, [wanted, versions])

  return (
    <section className="file-versions" aria-labelledby="file-versions">
      <h3 id="file-versions" ref={heading} tabIndex={-1}>
        {text.files.versions}
      </h3>
      {versions === 'failed' ? (
        <p className="muted">{text.files.versionsFailed}</p>
      ) : versions === null ? (
        <Loading of="list" count={2}>
          {text.main.loading}
        </Loading>
      ) : (
        <ol className="version-list">
          {versions.map((v) => (
            <li key={v.version} className="version">
              {v.by ? <ActorAvatar actor={v.by} /> : null}
              <span className="version-text">
                <span className="version-name">
                  {text.files.versionName(v.version)}
                  {v.version === file.version ? (
                    <span className="version-current">{text.files.versionCurrent}</span>
                  ) : null}
                </span>
                <span className="version-meta">
                  {v.by ? `${actorName(v.by)} · ` : null}
                  <When at={v.at} /> · {fileSize(v.size)}
                </span>
              </span>
              <a
                className="aina-icon-button"
                href={`${contentUrl(project.id, file.id, v.version)}?download`}
                download
                aria-label={text.files.versionDownload(v.version)}
              >
                <AinaIcon name="download" />
              </a>
              {v.version === file.version || readOnly ? null : (
                <Button
                  variant="ghost"
                  small
                  aria-label={text.files.versionRestoreOf(v.version)}
                  onClick={() => void library.restoreVersion(beginEdit(project.id), file, v.version)}
                >
                  {text.files.versionRestore}
                </Button>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
