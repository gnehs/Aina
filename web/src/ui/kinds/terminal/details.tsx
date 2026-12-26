import { AinaIcon, Button, IconButton } from '@aina/ui'
import { noAutofill } from '@aina/ui/no-autofill'
import './terminal.css'
import { type FormEvent, type ReactNode, useEffect, useId, useState } from 'react'
import { api } from '../../../api/client'
import { canSeeHistory, type NodeId, type Project } from '../../../domain'
import { reportFailure } from '../../../state/feedback'
import { useRoute } from '../../../state/router'
import { useWorkspace } from '../../../state/workspace'
import { text } from '../../../text'
import { absoluteTime, relativeTime } from '../../format'
import { DetailsAction } from '../../main/Details'
import { useDrillDown } from '../../main/detailsPages'
import { leaveDetails, openHistory } from '../../overlays'
import { AgentAvatar, agentFaceOf, SwitchRow } from '../../parts'
import { Confirm } from '../../share/parts'
import { isAllowed, keyOf, type Refused as RefusedOne } from './blocked'
import { type Command, type Inside, type Page, type TerminalView, tabsOf, useTerminal, useTerminalState } from './live'
import { siteOf, siteSets } from './sites'

const t = text.terminal

/** The details of a terminal: a first page that only says how things stand, and a page for each row of it. */
export default function Details() {
  const route = useRoute()
  const project = useWorkspace((s) =>
    route.name === 'node' ? s.projects.find((p) => p.id === route.projectId) : undefined,
  )
  return route.name === 'node' && project ? <OfNode project={project} nodeId={route.nodeId} /> : null
}
function OfNode({ project, nodeId }: { project: Project; nodeId: NodeId }) {
  const view = useTerminal(project.id)
  return view ? <Body view={view} project={project} nodeId={nodeId} /> : null
}

type Change = (work: () => Promise<unknown>) => Promise<boolean>

/** A connection this person can let through, and has not yet. */
const waitsForThem = (inside: Inside, b: RefusedOne) =>
  inside.mayAllow && b.why === 'not_listed' && !isAllowed(inside.sites, b)

function Body({ view, project, nodeId }: { view: TerminalView; project: Project; nodeId: NodeId }) {
  const { link, desk, picked, blocked, page } = useTerminalState(view)
  const [busy, setBusy] = useState(false)
  const { root, go } = useDrillDown<Page>(page, (to) => view.show(to))
  // Also none for whoever was turned away since: what was read before is not theirs to see.
  const inside = link === 'ended' || desk?.problem ? null : (desk?.inside ?? null)
  const tabs = new Set(inside ? tabsOf(inside, picked) : [])
  const older = inside?.commands.filter((c) => !tabs.has(c)) ?? []

  // What has a row on the first page, and so a page under it.
  const has: Record<Page, boolean> = {
    agents: !!inside?.agents.length,
    sites: !!inside && (inside.mayAllow || inside.sites.length > 0 || blocked.length > 0),
    addresses: !!inside?.addresses.length,
    folder: !!inside,
    older: older.length > 0,
  }
  // What a page was about can go while it is shown: a right is taken back, or what it listed is gone.
  const gone = !!desk && page !== null && !has[page]
  useEffect(() => {
    if (gone) view.show(null)
  }, [gone, view])

  const change: Change = async (work) => {
    setBusy(true)
    try {
      await work()
      return true
    } catch (error) {
      reportFailure(error)
      return false
    } finally {
      setBusy(false)
    }
  }
  const parts = inside && { inside, view, busy, change }
  return (
    <div className="details-pages terminal-details" ref={root}>
      {page === null ? (
        <First
          inside={inside}
          blocked={blocked}
          older={older.length}
          has={has}
          go={go}
          onHistory={
            canSeeHistory(project)
              ? () => leaveDetails(() => openHistory({ projectId: project.id, nodeId }))
              : undefined
          }
        />
      ) : !parts || !has[page] ? null : page === 'agents' ? (
        <Agents {...parts} />
      ) : page === 'sites' ? (
        <Sites {...parts} blocked={blocked} />
      ) : page === 'addresses' ? (
        <Addresses {...parts} />
      ) : page === 'folder' ? (
        <Folder {...parts} mac={desk?.kind === 'macos'} />
      ) : (
        <Older {...parts} commands={older} />
      )}
    </div>
  )
}
type Parts = { inside: Inside; view: TerminalView; busy: boolean; change: Change }

/** How things stand, one line each. What has nothing to say has no line. */
function First({
  inside,
  blocked,
  older,
  has,
  go,
  onHistory,
}: {
  inside: Inside | null
  blocked: readonly RefusedOne[]
  older: number
  has: Record<Page, boolean>
  go: (page: Page) => void
  onHistory: (() => void) | undefined
}) {
  const { row } = text.app
  const paused = inside?.agents.filter((a) => a.paused).length ?? 0
  const waiting = inside ? blocked.filter((b) => waitsForThem(inside, b)).length : 0
  const open = inside?.addresses.filter((a) => a.allowed).length ?? 0
  return (
    <ul className="details-actions">
      {inside && has.agents ? (
        <DetailsAction
          row="agents"
          icon={<AinaIcon name="bot" />}
          label={t.agents}
          value={paused ? t.row.paused(paused) : row.count(inside.agents.length)}
          more
          onPress={() => go('agents')}
        />
      ) : null}
      {inside && has.sites ? (
        <DetailsAction
          row="sites"
          icon={<AinaIcon name="global" />}
          label={t.sites}
          value={waiting ? t.row.blocked(waiting) : inside.sites.length ? row.count(inside.sites.length) : row.none}
          warn={waiting > 0}
          more
          onPress={() => go('sites')}
        />
      ) : null}
      {has.addresses ? (
        <DetailsAction
          row="addresses"
          icon={<AinaIcon name="server" />}
          label={t.addresses}
          value={open ? t.row.open(open) : t.row.closed}
          more
          onPress={() => go('addresses')}
        />
      ) : null}
      {inside && has.folder ? (
        <DetailsAction
          row="folder"
          icon={<AinaIcon name="folder-open" />}
          label={t.folder}
          value={t.row.size(inside.usage.diskMb ?? inside.usage.memoryMb)}
          more
          onPress={() => go('folder')}
        />
      ) : null}
      {has.older ? (
        <DetailsAction
          row="older"
          icon={<AinaIcon name="clock-circle" />}
          label={t.older}
          value={row.count(older)}
          more
          onPress={() => go('older')}
        />
      ) : null}
      {onHistory ? (
        <DetailsAction icon={<AinaIcon name="history" />} label={text.history.title} more onPress={onHistory} />
      ) : null}
    </ul>
  )
}

function Older({ commands, view }: Parts & { commands: readonly Command[] }) {
  return (
    <ul className="terminal-older">
      {commands.map((c) => (
        <li key={c.id}>
          {/* The drawer lies over the screen it is shown on. */}
          <button type="button" onClick={() => leaveDetails(() => view.pick(c.id))}>
            {c.agent ? (
              <AgentAvatar agent={c.agent} size={20} beside />
            ) : (
              <AinaIcon name="programming" width={20} height={20} />
            )}
            <code>{t.tabName(c)}</code>
            <span className="muted">
              {text.joins.leading([c.agent ? c.by : '', t.status(c)].filter(Boolean))}
              <time dateTime={c.startedAt} title={absoluteTime(c.startedAt)}>
                {relativeTime(c.startedAt)}
              </time>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

function Folder({ inside, view, busy, change, mac }: Parts & { mac: boolean }) {
  return (
    <>
      <section>
        {inside.limits ? <p>{t.usage(inside.usage, inside.limits)}</p> : null}
        {inside.otherShells ? <p>{t.otherShells(inside.otherShells)}</p> : null}
        {inside.usage.memoryMb > 0 ? <StopAll {...{ inside, view, busy, change }} /> : null}
      </section>
      <p className="muted">{t.folderNote}</p>
      {mac ? <p className="muted">{t.macNote}</p> : null}
    </>
  )
}

/** Also ends what a command left behind on purpose, which has no tab of its own to stop it from. */
function StopAll({ view, busy, change }: Parts) {
  const [asking, setAsking] = useState(false)
  return (
    <>
      <Button small disabled={busy} onClick={() => setAsking(true)}>
        {t.stopAll}
      </Button>
      <Confirm
        open={asking}
        title={t.stopAllTitle}
        body={t.stopAllBody}
        confirm={t.stopAll}
        danger
        onClose={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false)
          void change(() => api.call('terminal.stop', { projectId: view.projectId, id: null }))
        }}
      />
    </>
  )
}

function Agents({ inside, view, busy, change }: Parts) {
  return (
    <ul className="terminal-list">
      {inside.agents.map((a) => (
        <li key={a.agentId}>
          <AgentAvatar agent={agentFaceOf(a)} size={24} beside />
          <span className="terminal-list-name">
            {t.agentName(a.name, a.owner)}
            {a.paused ? <span className="muted">{t.paused}</span> : null}
          </span>
          {a.mayPause ? (
            <IconButton
              label={a.paused ? t.resumeOf(a.name) : t.pauseOf(a.name)}
              title={a.paused ? t.resume : t.pause}
              disabled={busy}
              onClick={() =>
                void change(() =>
                  api.call('terminal.pause', { projectId: view.projectId, agentId: a.agentId, paused: !a.paused }),
                )
              }
            >
              {a.paused ? <AinaIcon name="play" /> : <AinaIcon name="pause" />}
            </IconButton>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

/** What was turned away comes first: it is what somebody came here to decide. */
function Sites({ inside, view, busy, change, blocked }: Parts & { blocked: readonly RefusedOne[] }) {
  const id = useId()
  const { projectId } = view
  const { sites, mayAllow } = inside
  const set = (site: string, allowed: boolean) => api.call('terminal.set_site', { projectId, site, allowed })
  const add = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    const site = String(new FormData(form).get('site') ?? '')
    if (await change(() => set(site, true))) form.reset()
  }
  const missing = siteSets.filter((s) => s.sites.some((x) => !sites.includes(x)))
  return (
    <>
      {blocked.length ? <Refused {...{ inside, view, busy, change, blocked }} /> : null}
      <section className="terminal-allowed">
        {sites.length ? (
          <ul className="terminal-list">
            {sites.map((site) => (
              <li key={site}>
                <span className="terminal-list-name">{site}</span>
                {mayAllow ? (
                  <IconButton
                    label={t.forbid(site)}
                    title={t.forbid(site)}
                    disabled={busy}
                    onClick={() => void change(() => set(site, false))}
                  >
                    <AinaIcon name="close" />
                  </IconButton>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">{t.noSites}</p>
        )}
        {mayAllow ? (
          <form className="terminal-add" onSubmit={(e) => void add(e)}>
            <label className="visually-hidden" htmlFor={id}>
              {t.addSite}
            </label>
            <input
              className="aina-input"
              id={id}
              name="site"
              required
              maxLength={300}
              placeholder="example.com"
              {...noAutofill}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              inputMode="url"
              enterKeyHint="done"
              aria-describedby={`${id}-note`}
            />
            <Button type="submit" small variant="primary" disabled={busy}>
              {t.allow}
            </Button>
          </form>
        ) : null}
        {mayAllow ? (
          <p className="muted" id={`${id}-note`}>
            {t.sitesNote}
          </p>
        ) : null}
      </section>
      {mayAllow && missing.length ? (
        <Part title={t.commonSites}>
          <div className="terminal-sets">
            {missing.map((s) => (
              <Button
                key={s.name}
                small
                title={text.joins.list(s.sites)}
                disabled={busy}
                onClick={() =>
                  void change(async () => {
                    for (const site of s.sites) await set(site, true)
                  })
                }
              >
                {t.addSet(s.name)}
              </Button>
            ))}
          </div>
        </Part>
      ) : null}
    </>
  )
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="block-title">
        {title}
      </h3>
      {children}
    </section>
  )
}

/** One that is let through stays, marked, so that the others do not move under the button just pressed. */
function Refused({ inside, blocked, view, busy, change }: Parts & { blocked: readonly RefusedOne[] }) {
  return (
    <Part title={t.blocked}>
      <ul className="terminal-list">
        {blocked.map((b) => {
          const site = siteOf(b)
          const allowed = isAllowed(inside.sites, b)
          return (
            <li key={keyOf(b)}>
              <span className="terminal-list-name">
                {site}
                <span className="muted">{allowed ? t.allowedNow : t.blockedWhy[b.why](b.count)}</span>
              </span>
              {waitsForThem(inside, b) ? (
                <Button
                  small
                  aria-label={t.allowOf(site)}
                  disabled={busy}
                  onClick={() =>
                    void change(() => api.call('terminal.set_site', { projectId: view.projectId, site, allowed: true }))
                  }
                >
                  {t.allow}
                </Button>
              ) : null}
            </li>
          )
        })}
      </ul>
      {/* Who else to ask, where there is something to ask for and no button. */}
      {!inside.mayAllow && blocked.some((b) => b.why === 'not_listed' && !isAllowed(inside.sites, b)) ? (
        <p className="muted">{t.ownerDecides}</p>
      ) : null}
    </Part>
  )
}

function Addresses({ inside, view, busy, change }: Parts) {
  return (
    <ul className="terminal-list">
      {inside.addresses.map((a) => {
        const name = t.address(a.host, a.ports)
        return (
          <li key={a.id}>
            {inside.mayAllow ? (
              <SwitchRow
                title={name}
                checked={a.allowed}
                disabled={busy}
                onChange={(allowed) =>
                  void change(() =>
                    api.call('terminal.set_address', { projectId: view.projectId, addressId: a.id, allowed }),
                  )
                }
              />
            ) : (
              <span className="terminal-list-name">{name}</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
