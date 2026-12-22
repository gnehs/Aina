import { Progress, ProgressIndicator, ProgressTrack } from '@ui-sdk/react/progress'
import { ChevronDown, ChevronUp, CircleAlert, CircleCheck, RotateCcw, WifiOff, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import '../../styles/files.css'
import { filesRoute, navigate } from '../../state/router'
import { dropUploads, isActive, retryUploads, type Upload, useUploads } from '../../state/uploads'
import { text } from '../../text'
import { dataAttrs } from '../dom'
import { FileName } from './FileList'
import { reveal } from './reveal'
import { fileKey } from './rows'

/** Rows past this are counted, not drawn: the ones that need someone come first. */
const SHOWN = 100
const t = text.files.upload

const weight = (u: Upload) => (u.status === 'failed' ? 0 : u.status === 'waiting' ? 2 : u.status === 'done' ? 3 : 1)

/** The uploads of this tab, on every page of Aina, until they are done and dismissed. */
export default function UploadTray() {
  const uploads = useUploads()
  const [open, setOpen] = useState(true)
  const [said, setSaid] = useState('')

  const active = uploads.filter(isActive)
  const failed = uploads.filter((u) => u.status === 'failed')
  const done = uploads.length - active.length - failed.length
  const running = active.length > 0
  const summary = running
    ? t.running(done, uploads.length)
    : failed.length
      ? t.finishedWithFailures(done, failed.length)
      : t.finished(done)

  // Said when a batch starts and when it ends; the counts in between would talk over everything else.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the start and the end are said
  useEffect(() => setSaid(uploads.length ? summary : ''), [running, uploads.length === 0])

  if (!uploads.length) return null
  const bytes = uploads.reduce((n, u) => n + u.size, 0)
  const sent = uploads.reduce((n, u) => n + (u.status === 'done' ? u.size : Math.min(u.sent, u.size)), 0)
  const rows = [...uploads].sort((a, b) => weight(a) - weight(b) || a.id - b.id)

  return (
    <section className="uploads" aria-label={t.tray}>
      <p className="visually-hidden" role="status">
        {said}
      </p>
      <header className="uploads-head">
        <span className="uploads-summary">{summary}</span>
        <button
          type="button"
          className="icon-button"
          aria-label={open ? t.collapse : t.expand}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? (
            <ChevronDown size={18} strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <ChevronUp size={18} strokeWidth={1.75} aria-hidden="true" />
          )}
        </button>
        {running ? null : (
          <button
            type="button"
            className="icon-button"
            aria-label={t.close}
            onClick={() => dropUploads(uploads.map((u) => u.id))}
          >
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
      </header>
      {running ? (
        <Progress className="progress uploads-total" value={bytes ? (sent / bytes) * 100 : null} aria-label={t.total}>
          <ProgressTrack className="progress-track">
            <ProgressIndicator className="progress-bar" />
          </ProgressTrack>
        </Progress>
      ) : null}
      {open ? (
        <>
          <ul className="uploads-list">
            {rows.slice(0, SHOWN).map((u) => (
              <UploadRow key={u.id} upload={u} />
            ))}
            {rows.length > SHOWN ? <li className="uploads-more">{t.more(rows.length - SHOWN)}</li> : null}
          </ul>
          {running || failed.length ? (
            <div className="uploads-foot">
              {failed.length ? (
                <button type="button" className="button small" onClick={() => retryUploads(failed.map((u) => u.id))}>
                  <RotateCcw size={14} strokeWidth={1.75} aria-hidden="true" />
                  {t.retryAll(failed.length)}
                </button>
              ) : null}
              {running ? (
                <button
                  type="button"
                  className="button ghost small"
                  onClick={() => dropUploads(active.map((u) => u.id))}
                >
                  {t.cancelAll}
                </button>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  )
}

function UploadRow({ upload: u }: { upload: Upload }) {
  const percent = u.size ? Math.min(100, Math.floor((u.sent / u.size) * 100)) : 0
  const version = u.result?.version ?? 1
  const state =
    u.status === 'waiting'
      ? t.waiting
      : u.status === 'sending'
        ? t.sending(percent)
        : u.status === 'offline'
          ? t.offline
          : u.status === 'done'
            ? version > 1
              ? t.newVersion(version)
              : t.done
            : u.problem
  const Icon =
    u.status === 'done' ? CircleCheck : u.status === 'failed' ? CircleAlert : u.status === 'offline' ? WifiOff : null
  return (
    <li className="upload" {...dataAttrs({ 'data-status': u.status })}>
      <span className="upload-text">
        {u.status === 'done' ? (
          <button
            type="button"
            className="upload-name upload-open"
            aria-label={t.openFolder(u.name)}
            onClick={() => {
              navigate(filesRoute(u.projectId, u.folder))
              if (u.result) reveal({ projectId: u.projectId, key: fileKey(u.result.id) })
            }}
          >
            <FileName name={u.name} />
          </button>
        ) : (
          <span className="upload-name">
            <FileName name={u.name} />
          </span>
        )}
        <span className="upload-state">
          {Icon ? <Icon size={14} strokeWidth={1.75} aria-hidden="true" /> : null}
          {state}
        </span>
        {u.status === 'sending' || u.status === 'offline' ? (
          <Progress className="progress" value={percent} aria-label={t.progressOf(u.name)}>
            <ProgressTrack className="progress-track">
              <ProgressIndicator className="progress-bar" />
            </ProgressTrack>
          </Progress>
        ) : null}
      </span>
      {u.status === 'failed' ? (
        <button
          type="button"
          className="icon-button"
          aria-label={t.retryName(u.name)}
          onClick={() => retryUploads([u.id])}
        >
          <RotateCcw size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
      ) : null}
      {u.status === 'done' ? null : (
        <button
          type="button"
          className="icon-button"
          aria-label={u.status === 'failed' ? t.dismiss(u.name) : t.cancel(u.name)}
          onClick={() => dropUploads([u.id])}
        >
          <X size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
      )}
    </li>
  )
}
