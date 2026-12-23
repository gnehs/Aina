import { Button, IconButton } from '@aina/ui'
import './terminal/terminal.css'
import { Check, CircleAlert, LoaderCircle, Plus, Square, SquareTerminal, X } from 'lucide-react'
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { ProjectId } from '../../domain'
import { reportFailure } from '../../state/feedback'
import { useRoute } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { useCovered } from '../hooks'
import { useDetails } from '../main/Details'
import { AgentAvatar } from '../parts'
import { keyOf, noticeOf, type Refused } from './terminal/blocked'
import { type Command, shownOf, type TerminalView, tabsOf, useTerminal, useTerminalState } from './terminal/live'
import { CommandScreen } from './terminal/Screen'
import { siteOf } from './terminal/sites'

const t = text.terminal
const PANEL = 'terminal-panel'
const tabId = (c: Command) => `terminal-tab-${c.id}`

export default function View() {
  const route = useRoute()
  const project = useWorkspace((s) =>
    route.name === 'node' ? s.projects.find((p) => p.id === route.projectId) : undefined,
  )
  if (route.name !== 'node' || !project) return null
  return <TerminalPane key={project.id} projectId={route.projectId} retired={project.lifecycle === 'retired'} />
}

function TerminalPane({ projectId, retired }: { projectId: ProjectId; retired: boolean }) {
  const view = useTerminal(projectId)
  return view ? <Pane view={view} retired={retired} /> : null
}

function Pane({ view, retired }: { view: TerminalView; retired: boolean }) {
  const { link, desk, picked, blocked } = useTerminalState(view)
  const [busy, setBusy] = useState(false)
  const covered = useCovered()
  const { projectId } = view

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await work()
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }
  const openShell = () =>
    void run(async () => {
      // The screen tells the shell its real size as soon as it is shown.
      const { id } = await api.call('terminal.open_shell', { projectId, cols: 100, rows: 30 })
      view.pick(id)
    })
  const stop = ({ id, kind }: Command) =>
    void run(async () => {
      await api.call('terminal.stop', { projectId, id })
      if (kind === 'shell') view.pick(null)
    })

  if (link === 'ended') return <p className="terminal-alone muted">{t.ended}</p>
  if (!desk) {
    return (
      <p className="terminal-alone muted" role="status">
        <span className="late">{link === 'lost' ? t.lost : t.loading}</span>
      </p>
    )
  }
  if (desk.problem) {
    return (
      <div className="terminal-alone" role="status">
        <h2>{t.unavailable}</h2>
        <p className="muted">{desk.problem}</p>
      </div>
    )
  }
  const { inside } = desk
  if (!inside) {
    return (
      <div className="terminal-alone" role="status">
        {desk.running.length ? (
          <span className="avatars">
            {desk.running.map((a) => (
              <AgentAvatar key={a.id} agent={a} size={40} beside />
            ))}
          </span>
        ) : null}
        <h2>{desk.running.length ? t.runningBy(desk.running.map((a) => a.name)) : t.quiet}</h2>
        <p className="muted">{t.developersOnly}</p>
      </div>
    )
  }

  const tabs = tabsOf(inside, picked)
  const shown = shownOf(tabs, picked)
  if (!shown) {
    return (
      <div className="terminal-alone">
        <h2>{t.emptyTitle}</h2>
        <p className="muted">{t.emptyBody}</p>
        {retired ? null : (
          <Button variant="primary" disabled={busy} onClick={openShell}>
            <SquareTerminal size={16} strokeWidth={1.75} aria-hidden="true" />
            {t.openShell}
          </Button>
        )}
      </div>
    )
  }

  return (
    <section className="terminal-pane" aria-label={t.label} style={{ paddingBlockEnd: covered }}>
      <div className="terminal-top">
        <Tabs tabs={tabs} shown={shown.id} onPick={(id) => view.pick(id)} />
        {retired ? null : (
          <IconButton label={t.openShell} title={t.openShell} disabled={busy} onClick={openShell}>
            <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
          </IconButton>
        )}
      </div>
      {inside.mayAllow ? <Blocked sites={inside.sites} blocked={blocked} view={view} /> : null}
      <div className="terminal-panel" role="tabpanel" id={PANEL} aria-labelledby={tabId(shown)}>
        <Bar command={shown} busy={busy} lost={link === 'lost'} onStop={() => stop(shown)} />
        <CommandScreen
          key={shown.id}
          view={view}
          command={shown}
          onLeave={() => document.getElementById(tabId(shown))?.focus()}
        />
      </div>
    </section>
  )
}

function Mark({ command }: { command: Command }) {
  const { end } = command
  if (!end) return <LoaderCircle className="terminal-mark" data-now="running" size={14} strokeWidth={2} aria-hidden />
  if (end.code === 0) return <Check className="terminal-mark" data-now="done" size={14} strokeWidth={2} aria-hidden />
  if (end.why === 'stopped') return <Square className="terminal-mark" size={12} strokeWidth={2} aria-hidden />
  return <CircleAlert className="terminal-mark" data-now="failed" size={14} strokeWidth={2} aria-hidden />
}

/** Picked by pressing, not by moving to it: each brings its output from the server. */
function Tabs({ tabs, shown, onPick }: { tabs: readonly Command[]; shown: string; onPick: (id: string) => void }) {
  const list = useRef<HTMLDivElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: brought into view when another one is shown
  useEffect(() => {
    const el = list.current
    if (!el) return
    const reveal = () =>
      el.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const resized = new ResizeObserver(reveal)
    resized.observe(el)
    return () => resized.disconnect()
  }, [shown])
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')]
    const at = all.indexOf(e.target as HTMLElement)
    const to = {
      ArrowRight: all[(at + 1) % all.length],
      ArrowLeft: all.at(at - 1),
      Home: all[0],
      End: all.at(-1),
    }[e.key]
    if (!to || at < 0) return
    e.preventDefault()
    to.focus()
  }
  return (
    <div className="terminal-tabs" role="tablist" aria-label={t.tabs} ref={list} onKeyDown={move}>
      {tabs.map((c) => (
        <button
          key={c.id}
          id={tabId(c)}
          type="button"
          role="tab"
          className="terminal-tab"
          aria-selected={c.id === shown}
          tabIndex={c.id === shown ? 0 : -1}
          onClick={() => onPick(c.id)}
        >
          {c.kind === 'shell' ? (
            <SquareTerminal className="terminal-mark" size={14} strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <Mark command={c} />
          )}
          <span className="terminal-tab-name">{t.tabName(c)}</span>
          <span className="visually-hidden">{t.status(c)}</span>
        </button>
      ))}
    </div>
  )
}

function useSeconds(running: boolean) {
  const [, tick] = useState(0)
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [running])
}

/** What is on screen: the command, who runs it and how it goes. */
function Bar({
  command: c,
  busy,
  lost,
  onStop,
}: {
  command: Command
  busy: boolean
  lost: boolean
  onStop: () => void
}) {
  useSeconds(c.end === null)
  const shell = c.kind === 'shell'
  return (
    <div className="terminal-bar">
      {c.agent ? <AgentAvatar agent={c.agent} beside /> : null}
      <div className="terminal-bar-text">
        {shell ? <strong>{t.shell}</strong> : <code>{c.text}</code>}
        <span className="muted" role={lost ? 'status' : undefined}>
          {lost ? t.lost : [shell ? t.shellNote : c.by, t.status(c), c.reason].filter(Boolean).join('，')}
        </span>
      </div>
      {c.end ? null : (
        <Button small disabled={busy} onClick={onStop}>
          {shell ? (
            <X size={15} strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <Square size={13} strokeWidth={2} aria-hidden="true" />
          )}
          {shell ? t.closeShell : t.stop}
        </Button>
      )}
    </div>
  )
}

/** Between one notice and the next, so that the second press of a double click finds nothing to press. */
const pauseMs = 1000

/**
 * A site a command could not reach, where whoever decides can let it through at once. It stays about that
 * one until it is dealt with, whatever else is turned away meanwhile.
 */
function Blocked({
  sites,
  blocked,
  view,
}: {
  sites: readonly string[]
  blocked: readonly Refused[]
  view: TerminalView
}) {
  const { open, setOpen } = useDetails()
  const [busy, setBusy] = useState(false)
  const [resting, setResting] = useState(false)
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set())
  const [about, setAbout] = useState<string | null>(null)
  const notice = resting ? null : noticeOf(blocked, sites, dismissed, about)
  if (notice && keyOf(notice.about) !== about) setAbout(keyOf(notice.about))
  if (!notice) return null
  const site = siteOf(notice.about)
  const rest = () => {
    setResting(true)
    setTimeout(() => setResting(false), pauseMs)
  }
  const allow = async () => {
    setBusy(true)
    await api.call('terminal.set_site', { projectId: view.projectId, site, allowed: true }).catch(reportFailure)
    setBusy(false)
    rest()
  }
  const dismiss = () => {
    setDismissed(new Set([...dismissed, ...notice.waiting.map(keyOf)]))
    rest()
  }
  return (
    <div className="terminal-blocked" role="status">
      <CircleAlert size={16} strokeWidth={1.75} aria-hidden="true" />
      <span>{t.blockedNow(site, notice.waiting.length - 1)}</span>
      <span className="terminal-blocked-actions">
        <Button small disabled={busy} onClick={() => void allow()}>
          {t.allow}
        </Button>
        {open ? null : (
          <Button small variant="ghost" onClick={() => setOpen(true)}>
            {t.seeAll}
          </Button>
        )}
        <IconButton label={t.dismiss} onClick={dismiss}>
          <X size={16} strokeWidth={1.75} aria-hidden="true" />
        </IconButton>
      </span>
    </div>
  )
}
