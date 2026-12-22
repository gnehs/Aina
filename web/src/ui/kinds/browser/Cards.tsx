/** What waits for the person: an agent asking for help or approval, or the page itself asking something. */
import { isComposing } from '@ui-sdk/core'
import { CircleHelp, FileUp, MessageSquare, ShieldQuestion } from 'lucide-react'
import { type FormEvent, type ReactNode, useId, useState } from 'react'
import type { DeskState } from '../../../../../server/src/actions/browser'
import { api } from '../../../api/client'
import type { ProjectId } from '../../../domain'
import { reportFailure } from '../../../state/feedback'
import { useLibrary } from '../../../state/files'
import { text } from '../../../text'
import type { Dialog } from './live'

const t = text.browser
export type DeskAgent = DeskState['agents'][number]
type Approval = DeskAgent['approvals'][number]

function Card({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section className="browser-card" aria-labelledby={id}>
      <span className="browser-card-icon" aria-hidden="true">
        {icon}
      </span>
      <div className="browser-card-body">
        <h2 id={id}>{title}</h2>
        {children}
      </div>
    </section>
  )
}

export function HelpCard({
  agent,
  busy,
  onTake,
  onDismiss,
}: {
  agent: DeskAgent & { help: NonNullable<DeskAgent['help']> }
  busy: boolean
  onTake: () => void
  onDismiss: () => void
}) {
  return (
    <Card
      icon={<CircleHelp size={18} strokeWidth={1.75} />}
      title={`${t.needs.help(agent.name)}：${t.helpWhy[agent.help.why]}`}
    >
      <p>{agent.help.message}</p>
      <div className="browser-card-actions">
        <button type="button" className="button primary" disabled={busy} onClick={onTake}>
          {t.take}
        </button>
        <button type="button" className="button" disabled={busy} onClick={onDismiss}>
          {t.dismiss}
        </button>
      </div>
    </Card>
  )
}

export function ApprovalCard({
  agent,
  approval: a,
  busy,
  shown,
  onSee,
  onDecide,
}: {
  agent: DeskAgent
  approval: Approval
  busy: boolean
  /** Its tab is the one on screen. */
  shown: boolean
  onSee: () => void
  onDecide: (decision: 'approve' | 'reject' | 'take') => void
}) {
  return (
    <Card
      icon={<ShieldQuestion size={18} strokeWidth={1.75} />}
      title={t.approvalTitle(agent.name, t.approvalKind[a.kind])}
    >
      <dl className="browser-facts">
        <dt>{t.approvalPage}</dt>
        <dd>
          <strong>{t.approvalButton(a.button, a.host)}</strong>
        </dd>
        <dt>{t.approvalSays}</dt>
        <dd>{a.what}</dd>
        {a.target ? (
          <>
            <dt>{t.approvalTarget}</dt>
            <dd>{a.target}</dd>
          </>
        ) : null}
        {a.amount ? (
          <>
            <dt>{t.approvalAmount}</dt>
            <dd>{a.amount}</dd>
          </>
        ) : null}
      </dl>
      <p className="muted">{t.approvalCheck}</p>
      <div className="browser-card-actions">
        <button type="button" className="button primary" disabled={busy} onClick={() => onDecide('approve')}>
          {t.approve}
        </button>
        <button type="button" className="button" disabled={busy} onClick={() => onDecide('reject')}>
          {t.reject}
        </button>
        <button type="button" className="button" disabled={busy} onClick={() => onDecide('take')}>
          {t.takeInstead}
        </button>
        {shown ? null : (
          <button type="button" className="button ghost" onClick={onSee}>
            {t.seeTab}
          </button>
        )}
      </div>
    </Card>
  )
}

export function DialogCard({
  dialog,
  onAnswer,
}: {
  dialog: Dialog
  onAnswer: (accept: boolean, answer: string) => void
}) {
  const [answer, setAnswer] = useState(dialog.preset)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    onAnswer(true, answer)
  }
  return (
    <Card icon={<MessageSquare size={18} strokeWidth={1.75} />} title={t.dialogTitle}>
      <p className="browser-said">{dialog.message}</p>
      <form className="browser-card-actions" onSubmit={submit}>
        {dialog.kind === 'prompt' ? (
          <input
            className="input"
            aria-label={t.dialogAnswer}
            value={answer}
            maxLength={2000}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && isComposing(e)) e.preventDefault()
            }}
            onChange={(e) => setAnswer(e.currentTarget.value)}
          />
        ) : null}
        <button type="submit" className="button primary">
          {t.ok}
        </button>
        {dialog.kind === 'alert' ? null : (
          <button type="button" className="button" onClick={() => onAnswer(false, '')}>
            {t.cancel}
          </button>
        )}
      </form>
    </Card>
  )
}

const MOST_SHOWN = 100

export function ChooserCard({
  projectId,
  tab,
  multiple,
  onDone,
}: {
  projectId: ProjectId
  tab: string
  multiple: boolean
  onDone: () => void
}) {
  const library = useLibrary(projectId)
  const [filter, setFilter] = useState('')
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const name = useId()
  const wanted = filter.trim().toLowerCase()
  const files =
    library.status === 'ready'
      ? library.files.filter((f) => `${f.folder}/${f.name}`.toLowerCase().includes(wanted)).slice(0, MOST_SHOWN)
      : []
  const send = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      const fileIds = library.status === 'ready' ? library.files.filter((f) => picked.has(f.id)).map((f) => f.id) : []
      await api.call('browser.attach', { projectId, tab, fileIds })
      onDone()
    } catch (error) {
      reportFailure(error)
      setBusy(false)
    }
  }
  return (
    <Card icon={<FileUp size={18} strokeWidth={1.75} />} title={t.chooserTitle}>
      <p className="muted">{t.chooserHint}</p>
      <form className="browser-chooser" onSubmit={(e) => void send(e)}>
        <input
          className="input"
          type="search"
          aria-label={t.chooserFilter}
          placeholder={t.chooserFilter}
          value={filter}
          onChange={(e) => setFilter(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.preventDefault()
          }}
        />
        <ul className="browser-files">
          {files.length === 0 ? <li className="muted">{t.chooserEmpty}</li> : null}
          {files.map((f) => (
            <li key={f.id}>
              <label>
                <input
                  type={multiple ? 'checkbox' : 'radio'}
                  name={name}
                  checked={picked.has(f.id)}
                  onChange={(e) => {
                    const { checked } = e.currentTarget
                    setPicked((all) => {
                      const next = new Set(multiple ? all : [])
                      if (checked) next.add(f.id)
                      else next.delete(f.id)
                      return next
                    })
                  }}
                />
                <span className="browser-file-name">{f.name}</span>
                {f.folder ? <span className="muted">{f.folder}</span> : null}
              </label>
            </li>
          ))}
        </ul>
        <div className="browser-card-actions">
          <button type="submit" className="button primary" disabled={busy || picked.size === 0}>
            {t.chooserSend}
          </button>
          <button type="button" className="button" onClick={onDone}>
            {t.cancel}
          </button>
        </div>
      </form>
    </Card>
  )
}
