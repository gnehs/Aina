import { AinaIcon, Button } from '@aina/ui'
import { noAutofill } from '@aina/ui/no-autofill'
/** What waits for the person: an agent asking for help or approval, or the page itself asking something. */
import { isComposing } from '@ui-sdk/core'
import { type FormEvent, type ReactNode, useId, useState } from 'react'
import type { DeskState } from '../../../../../server/src/actions/browser'
import { api } from '../../../api/client'
import type { ProjectId } from '../../../domain'
import { reportFailure } from '../../../state/feedback'
import { useLibrary } from '../../../state/files'
import { useWorkspace } from '../../../state/workspace'
import { text } from '../../../text'
import { AgentAvatar, agentFaceOf, faceOf } from '../../parts'
import type { Dialog } from './live'
import type { Tab } from './TabIcon'

const t = text.browser
export type DeskAgent = DeskState['agents'][number]
type Approval = DeskAgent['approvals'][number]
type FillSite = Extract<Approval, { type: 'fill' }>['site']

/** `agent`: it asks. Without one the page does, and gets neither a face nor the color of the agents. */
function Card({
  agent,
  icon,
  title,
  children,
}: {
  agent?: DeskAgent
  icon?: ReactNode
  title: string
  children: ReactNode
}) {
  const id = useId()
  const me = useWorkspace((s) => s.me)
  return (
    <section className="browser-card" data-aina-on={agent ? 'agent' : 'side'} aria-labelledby={id}>
      {agent && me ? <AgentAvatar agent={{ ...agentFaceOf(agent), owner: faceOf(me) }} beside /> : icon}
      <div className="browser-card-body">
        <h2 id={id}>{title}</h2>
        {children}
      </div>
    </section>
  )
}

export function HelpCard({
  agent,
  host,
  busy,
  over,
  onTake,
  onDismiss,
}: {
  agent: DeskAgent & { help: NonNullable<DeskAgent['help']> }
  /** The site its tab is on, as Aina sees it. Empty: none. */
  host: string
  busy: boolean
  /** It stands over the page, where taking over is the last of the buttons, at the right. */
  over: boolean
  onTake: () => void
  onDismiss: () => void
}) {
  const take = (
    <Button key="take" variant="primary" disabled={busy} onClick={onTake}>
      {t.take}
    </Button>
  )
  const dismiss = (
    <Button key="dismiss" disabled={busy} onClick={onDismiss}>
      {t.dismiss}
    </Button>
  )
  return (
    <Card agent={agent} title={text.joins.labelled(t.needs.help(agent.name), t.helpWhy[agent.help.why])}>
      <p className="browser-words">{text.joins.quoted(agent.help.message)}</p>
      {host ? <p className="muted">{t.helpAt(host)}</p> : null}
      <div className="browser-card-actions">{over ? [dismiss, take] : [take, dismiss]}</div>
    </Card>
  )
}

export function ApprovalCard({
  agent,
  approval: a,
  app,
  busy,
  shown,
  onSee,
  onDecide,
}: {
  agent: DeskAgent
  approval: Approval
  /** The app it tries out in that tab, which is on no site. */
  app: Tab['app']
  busy: boolean
  /** Its tab is the one on screen. */
  shown: boolean
  onSee: () => void
  onDecide: (decision: 'approve' | 'reject' | 'take') => void
}) {
  const title = { press: t.approvalTitle, fill: t.fillTitle, contents: t.contentsTitle }[a.type]
  return (
    <Card agent={agent} title={title(agent.name)}>
      {a.type === 'fill' ? (
        <Filled agent={agent.name} site={a.site} what={a.what} />
      ) : a.type === 'contents' ? (
        <Read agent={agent.name} origin={a.origin} what={a.what} />
      ) : (
        <>
          <dl className="browser-facts">
            <dt>{t.approvalSite}</dt>
            <dd className="browser-fact-site">{app ? t.approvalApp(app.title) : (a.host ?? t.approvalNoSite)}</dd>
            <dt>{t.approvalButton}</dt>
            <dd>{text.joins.quoted(a.button)}</dd>
          </dl>
          <p className="browser-says">{t.approvalSays(agent.name)}</p>
          <dl className="browser-facts">
            <dt>{t.approvalDoes}</dt>
            <dd>{text.joins.labelled(t.approvalKind[a.kind], a.what)}</dd>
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
        </>
      )}
      <div className="browser-card-actions">
        <Button variant="primary" disabled={busy} onClick={() => onDecide('approve')}>
          {a.type === 'press' ? t.approve : t.agree}
        </Button>
        <Button disabled={busy} onClick={() => onDecide('reject')}>
          {t.reject}
        </Button>
        <Button disabled={busy} onClick={() => onDecide('take')}>
          {t.takeInstead}
        </Button>
        {shown ? null : (
          <Button variant="ghost" onClick={onSee}>
            {t.seeTab}
          </Button>
        )}
      </div>
    </Card>
  )
}

/**
 * What it is to say yes to: which item, on which site, and which of what is hidden in it. The origin is written out
 * whole, however long: it is what tells one site from another that looks like it.
 */
function Filled({ agent, site, what }: { agent: string; site: FillSite; what: string }) {
  return (
    <>
      <dl className="browser-facts browser-fill">
        <dt>{t.fillItem}</dt>
        <dd>{site.name}</dd>
        <dt>{t.approvalSite}</dt>
        <dd className="browser-fact-site">{site.origin}</dd>
        <dt>{t.fillFields}</dt>
        <dd>{text.joins.list(site.hidden)}</dd>
      </dl>
      <p className="muted">{t.fillRemember}</p>
      <Says agent={agent} what={what} />
    </>
  )
}

/** The origin is written out whole here too. What the yes opens up is said before it is given. */
function Read({ agent, origin, what }: { agent: string; origin: string; what: string }) {
  return (
    <>
      <dl className="browser-facts browser-fill">
        <dt>{t.approvalSite}</dt>
        <dd className="browser-fact-site">{origin}</dd>
      </dl>
      <p className="muted">{t.contentsWarning}</p>
      <Says agent={agent} what={what} />
    </>
  )
}

/** The agent's own words, apart from what Aina saw. */
function Says({ agent, what }: { agent: string; what: string }) {
  return what ? (
    <>
      <p className="browser-says">{t.approvalSays(agent)}</p>
      <p className="browser-words">{text.joins.quoted(what)}</p>
    </>
  ) : null
}

export function DialogCard({
  dialog,
  host,
  onAnswer,
}: {
  dialog: Dialog
  host: string
  onAnswer: (accept: boolean, answer: string) => void
}) {
  const [answer, setAnswer] = useState(dialog.preset)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    onAnswer(true, answer)
  }
  return (
    <Card icon={<AinaIcon name="chat-square" width={18} height={18} />} title={t.dialogTitle(host)}>
      <p className="browser-said">{dialog.message}</p>
      <form className="browser-card-actions" onSubmit={submit}>
        {dialog.kind === 'prompt' ? (
          <input
            className="aina-input"
            {...noAutofill}
            aria-label={t.dialogAnswer}
            value={answer}
            maxLength={2000}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && isComposing(e)) e.preventDefault()
            }}
            onChange={(e) => setAnswer(e.currentTarget.value)}
          />
        ) : null}
        <Button type="submit" variant="primary">
          {t.ok}
        </Button>
        {dialog.kind === 'alert' ? null : <Button onClick={() => onAnswer(false, '')}>{t.cancel}</Button>}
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
    <Card icon={<AinaIcon name="file-send" width={18} height={18} />} title={t.chooserTitle}>
      <p className="muted">{t.chooserHint}</p>
      <form className="browser-chooser" onSubmit={(e) => void send(e)}>
        <input
          className="aina-input"
          {...noAutofill}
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
          <Button type="submit" variant="primary" disabled={busy || picked.size === 0}>
            {t.chooserSend}
          </Button>
          <Button onClick={onDone}>{t.cancel}</Button>
        </div>
      </form>
    </Card>
  )
}
