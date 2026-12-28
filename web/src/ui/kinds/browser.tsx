import { AinaIcon, Button, IconButton } from '@aina/ui'
import './browser/browser.css'
import './browser/frame.css'
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { DeskState } from '../../../../server/src/actions/browser'
import type { DevtoolsWant } from '../../../../server/src/browser/devtools-types'
import type { PageSize } from '../../../../server/src/browser/protocol'
import type { FindStep } from '../../../../server/src/core/browse-view'
import { movedBefore } from '../../../../server/src/core/tab-row'
import { api } from '../../api/client'
import type { ProjectId } from '../../domain'
import { refreshBrowsers } from '../../state/browsers'
import { reportFailure } from '../../state/feedback'
import { linkAnswered, useRoute } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { useMediaQuery } from '../hooks'
import { Alone, NotReady } from './Alone'
import { AgentBar } from './browser/AgentBar'
import { ApprovalCard, ChooserCard, type DeskAgent, DialogCard, HelpCard } from './browser/Cards'
import { DevTools } from './browser/DevTools'
import { DevtoolsLogs } from './browser/devtools-log'
import { FindBar } from './browser/FindBar'
import { History, type Open } from './browser/History'
import { type LiveView, useLive } from './browser/live'
import { MoreMenu, zoomFrom } from './browser/MoreMenu'
import { Omnibox } from './browser/Omnibox'
import { ErrorPage, NewTab } from './browser/OwnPages'
import { PageMenu } from './browser/PageMenu'
import { type ControlTo, statusOf } from './browser/Side'
import { Stage } from './browser/Stage'
import { isMac, type Shortcut, shortcutOf } from './browser/shortcuts'
import { hostOf } from './browser/shown-url'
import type { Tab } from './browser/TabIcon'
import { TabList } from './browser/TabList'
import { type TabActions, TabStrip } from './browser/TabStrip'
import { TopSites } from './browser/TopSites'
import { afterClosing } from './browser/tab-order'
import { Wipe } from './browser/Wipe'

const t = text.browser

/** Narrower than this, a page laid out for a computer is too small to read or press. */
const PHONE_STAGE = 600

export default function View() {
  const route = useRoute()
  const project = useWorkspace((s) =>
    route.name === 'node' ? s.projects.find((p) => p.id === route.projectId) : undefined,
  )
  if (route.name !== 'node' || !project) return null
  return (
    <BrowserPane
      key={route.projectId}
      projectId={route.projectId}
      retired={project.lifecycle === 'retired'}
      show={route.show}
    />
  )
}

/** Pictures are only made while someone can see them. */
function useOnScreen() {
  return useSyncExternalStore(
    (l) => {
      document.addEventListener('visibilitychange', l)
      return () => document.removeEventListener('visibilitychange', l)
    },
    () => document.visibilityState === 'visible',
  )
}

/** `show`: the tab a notification is about, or the agent whose tab it is. */
type PaneProps = { projectId: ProjectId; retired: boolean; show: string | undefined }

function BrowserPane(props: PaneProps) {
  const live = useLive(props.projectId)
  if (!live) return null
  return <Pane live={live} {...props} />
}

/** Tabs are numbered as they open, wherever they stand. */
const newest = (tabs: readonly Tab[]): Tab | undefined =>
  tabs.toSorted((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1))).at(-1)

/** The person's pick, else whatever needs them, else where an agent works, else the newest. */
function shownTab(desk: DeskState, picked: string | null): Tab | undefined {
  const of = (want: (a: DeskAgent) => boolean) => {
    const ids = new Set(desk.agents.filter(want).map((a) => a.agentId))
    return newest(desk.tabs.filter((x) => x.lane !== null && ids.has(x.lane)))
  }
  const asked = desk.agents.flatMap((a) => a.approvals)[0]?.tab
  return (
    desk.tabs.find((x) => x.id === picked) ??
    desk.tabs.find((x) => x.id === asked) ??
    of((a) => a.help !== null || a.state === 'human') ??
    of((a) => a.acting) ??
    newest(desk.tabs)
  )
}

function Pane({ live, projectId, retired, show }: PaneProps & { live: LiveView }) {
  const state = useSyncExternalStore(live.subscribe, live.get)
  const { desk } = state
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const onScreen = useOnScreen()
  const coarse = useMediaQuery('(pointer: coarse)')
  const [stage, setStage] = useState<HTMLDivElement | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const giveBack = useRef<HTMLButtonElement>(null)
  const address = useRef<HTMLInputElement>(null)
  const more = useRef<HTMLButtonElement>(null)

  const tab = desk ? shownTab(desk, picked) : undefined
  // Once the tabs are here. A tab that is gone leaves what would be shown anyway.
  useEffect(() => {
    if (!show || !desk) return
    const wanted = desk.tabs.find((x) => x.id === show) ?? newest(desk.tabs.filter((x) => x.lane === show))
    if (wanted) setPicked(wanted.id)
    linkAnswered()
  }, [show, desk])
  const agent = tab?.lane ? desk?.agents.find((a) => a.agentId === tab.lane) : undefined
  const control = !!tab && !retired && (tab.lane === null || agent?.state === 'human')
  const tabId = tab?.id ?? null
  const linked = state.link === 'open'
  /** Nothing was opened in it yet. Looking at it would start a browser for an empty page. */
  const blank = !!tab && tab.url === ''
  const trouble = tab?.trouble ?? null

  useEffect(() => {
    if (linked) live.watch(onScreen && !blank ? tabId : null)
  }, [live, tabId, onScreen, linked, blank])

  // A move shows at once, over whatever the server has said so far, until the server says the same.
  type TabMove = { readonly tab: string; readonly before: string | null }
  const [moves, setMoves] = useState<readonly TabMove[]>([])
  // Each says where a tab goes among the others as the one before left them, so they are sent in turn.
  const [sending, setSending] = useState(false)
  const unsent = useRef<TabMove[]>([])
  /** The same as `sending`, at once: two keys may come before the next drawing. */
  const underWay = useRef(false)
  const sendMoves = async () => {
    if (underWay.current) return
    underWay.current = true
    setSending(true)
    try {
      for (let next = unsent.current[0]; next; next = unsent.current[0]) {
        unsent.current.shift()
        await api.call('browser.move_tab', { projectId, ...next })
      }
    } catch (error) {
      unsent.current = []
      setMoves([])
      reportFailure(error)
    }
    underWay.current = false
    setSending(false)
  }
  const row = useMemo(() => {
    const byId = new Map((desk?.tabs ?? []).map((x) => [x.id, x]))
    const ids = moves.reduce((all, m) => movedBefore(all, m.tab, m.before), [...byId.keys()] as readonly string[])
    return ids.flatMap((id) => byId.get(id) ?? [])
  }, [desk?.tabs, moves])
  if (moves.length && !sending && desk?.tabs.every((x, i) => x.id === row[i]?.id)) setMoves([])
  // One the server never comes to agree with, because another screen moved it since, is given up.
  useEffect(() => {
    if (!moves.length || sending) return
    const timer = setTimeout(() => setMoves([]), 3000)
    return () => clearTimeout(timer)
  }, [moves, sending])

  // Each tab has its own, as in any browser. Those of a tab that is not in front keep collecting.
  const [logs] = useState(() => new DevtoolsLogs(live))
  const [withTools, setWithTools] = useState<ReadonlySet<string>>(new Set())
  const toolsOpen = tabId !== null && withTools.has(tabId)
  const showTools = (open: boolean) => {
    if (tabId === null) return
    if (!open) {
      logs.close(tabId)
      if (document.activeElement?.closest('.devtools')) more.current?.focus()
    }
    const next = new Set(withTools)
    if (open) next.add(tabId)
    else next.delete(tabId)
    setWithTools(next)
  }
  const askTools = useCallback(
    (want: DevtoolsWant) => (tabId === null ? Promise.resolve(null) : live.devtools(tabId, want)),
    [live, tabId],
  )
  const onF12 = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== 'F12' || tabId === null || blank || !onScreen) return
    e.preventDefault()
    showTools(!toolsOpen)
  })
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onF12(e)
    document.addEventListener('keydown', listen)
    return () => document.removeEventListener('keydown', listen)
  }, [])

  // The mark in the tree follows at once what this page already knows.
  const standing = desk?.agents.map((a) => `${a.state} ${a.acting} ${!!a.help} ${a.approvals.length}`).join() ?? ''
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked again when an agent's standing changes
  useEffect(refreshBrowsers, [standing])

  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    if (!stage) return
    const watch = new ResizeObserver(([e]) => setNarrow((e?.contentRect.width ?? PHONE_STAGE) < PHONE_STAGE))
    watch.observe(stage)
    return () => watch.disconnect()
  }, [stage])
  const [wideAnyway, setWideAnyway] = useState(false)
  const phone = control && narrow && !wideAnyway
  // The page is as large as the room for it. An agent's tab keeps its own size until the person takes over.
  useEffect(() => {
    if (!linked || !control || tabId === null || blank || !stage) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let sent = ''
    const fit = () => {
      const size = sizeFor(stage, phone, wideAnyway)
      if (JSON.stringify(size) === sent) return
      sent = JSON.stringify(size)
      live.send({ type: 'resize', size })
    }
    fit()
    const watch = new ResizeObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(fit, 120)
    })
    watch.observe(stage)
    return () => {
      clearTimeout(timer)
      watch.disconnect()
    }
  }, [live, linked, phone, wideAnyway, control, tabId, blank, stage])

  // A tab the page opened comes to the front, unless it was asked for with Ctrl, Cmd or the middle button.
  const known = useRef<ReadonlySet<string> | null>(null)
  const list = desk?.tabs
  useEffect(() => {
    if (!list) return
    logs.keep(list)
    const before = known.current
    known.current = new Set(list.map((x) => x.id))
    const opened = before && control ? list.find((x) => !before.has(x.id) && x.opener === tabId) : undefined
    if (opened) setPicked(live.openBehind ? tabId : opened.id)
  }, [list, control, tabId, live, logs])

  /** Taking over is asking for the keyboard; on touch the person opens it when a field needs it. */
  const wasControl = useRef(control)
  useEffect(() => {
    if (control && !wasControl.current && !coarse) field.current?.focus({ preventScroll: true })
    wasControl.current = control
  }, [control, coarse])

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await work()
      refreshBrowsers()
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }
  const steer = (a: DeskAgent, to: ControlTo) =>
    void run(async () => {
      await api.call('browser.control', { projectId, agentId: a.agentId, to })
      if (to !== 'take') return
      const own = newest(desk?.tabs.filter((x) => x.lane === a.agentId) ?? [])
      if (own && tab?.lane !== a.agentId) setPicked(own.id)
    })

  /** Goes there, in a tab at hand or in a new one. Answers which. */
  const visit = async (
    url: string | null,
    { into, beside, show = true }: { into?: Tab | undefined; beside?: string | null; show?: boolean } = {},
  ): Promise<string | null> => {
    if (!into) live.openBehind = !show
    if (!show) setPicked(tabId)
    try {
      const r = await api.call('browser.visit', { projectId, tab: into?.id ?? null, url, beside: beside ?? null })
      if (show) setPicked(r.tab)
      return r.tab
    } catch (error) {
      reportFailure(error)
      return null
    }
  }
  /** A page takes the keyboard once it is asked for, which for a new tab is before it is there. */
  const pageNext = useRef(false)
  /** Without the ring of whoever moves about by keyboard: they went there by asking for a page. */
  const focusPage = () => {
    field.current?.focus({ preventScroll: true })
    delete field.current?.dataset.keys
  }
  const toPage = () => {
    if (coarse) return address.current?.blur()
    focusPage()
    pageNext.current = !field.current || document.activeElement !== field.current
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: it takes the keyboard once there is a page in the tab
  useEffect(() => {
    if (!pageNext.current || !field.current || !tabId) return
    pageNext.current = false
    focusPage()
  }, [tabId, blank, trouble === null])
  const goTo = async (url: string) => {
    toPage()
    return (await visit(url, { into: tab })) !== null
  }

  const [fresh, setFresh] = useState<string | null>(null)
  const actions: TabActions = {
    pick: setPicked,
    add: () => void visit(null).then(setFresh),
    close: (ids) => {
      const gone = new Set(ids)
      if (tabId !== null && gone.has(tabId)) {
        const next = afterClosing(
          row.filter((x) => x.id === tabId || !gone.has(x.id)),
          tabId,
        )
        setPicked(next)
      }
      void Promise.all(ids.map((id) => api.call('browser.close_tab', { projectId, tab: id }))).catch(reportFailure)
    },
    reload: (x) => (x.id === tabId ? live.go('reload') : void visit(x.url, { into: x, show: false })),
    duplicate: (x) => void visit(x.url || null, { beside: x.id }),
    move: (id, before) => {
      const move = { tab: id, before }
      setMoves((all) => [...all, move])
      // Of several moves of one tab only the last says where it ends up.
      if (unsent.current.at(-1)?.tab === id) unsent.current.pop()
      unsent.current.push(move)
      void sendMoves()
    },
  }

  const [finding, setFinding] = useState<{ tab: string; url: string } | null>(null)
  const [words, setWords] = useState('')
  const findField = useRef<HTMLInputElement>(null)
  const findStep = useRef<((step: FindStep) => void) | null>(null)
  // Another page has other words in it.
  const findOpen = control && !trouble && finding?.tab === tabId && finding?.url === tab?.url
  const find = () => {
    if (!tab?.url || !control) return
    if (findOpen) {
      findField.current?.focus()
      findField.current?.select()
    } else setFinding({ tab: tab.id, url: tab.url })
  }
  const page = {
    back: () => live.go('back'),
    forward: () => live.go('forward'),
    reload: () => live.go('reload'),
    stop: () => live.go('stop'),
    zoom: (zoom: number) => live.send({ type: 'zoom', zoom }),
    find,
  }
  const [clearing, setClearing] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  /** Counts what changed a new tab's sites from outside it. */
  const [places, setPlaces] = useState(0)
  /** Here when the tab in front is the person's to work and can go anywhere, else in a new one. */
  const open: Open = (url, here) => {
    const into = control && tab && !tab.app ? tab : undefined
    if (!here) return void visit(url, { beside: tabId, show: false })
    setHistoryOpen(false)
    if (into) toPage()
    void visit(url, { into, beside: tabId })
  }
  const closeHistory = () => {
    setHistoryOpen(false)
    setPlaces((n) => n + 1)
  }

  /** Answers whether it was done. What was not goes on to the page, or to the person's own browser. */
  const shortcut = (what: Shortcut, inPage: boolean): boolean => {
    if (what === 'address') {
      address.current?.focus()
      address.current?.select()
      return true
    }
    if (what === 'history') {
      // Over an agent's tab the key is left to the person's own browser.
      if (retired || (tab && !control)) return false
      setHistoryOpen(true)
      return true
    }
    if (!tab?.url || !control) return false
    switch (what) {
      case 'stop':
        if (!tab.loading || !inPage) return false
        page.stop()
        return true
      case 'reload':
      case 'reload_fresh':
        live.go(what)
        return true
      case 'back':
      case 'forward':
        if (tab[what]) live.go(what)
        return true
      case 'find':
        find()
        return true
      case 'find_next':
      case 'find_previous':
        if (!findOpen) find()
        else findStep.current?.(what === 'find_next' ? 'next' : 'previous')
        return true
      case 'zoom_in':
      case 'zoom_out':
        if (!tab.app) page.zoom(zoomFrom(tab.zoom, what === 'zoom_in' ? 'in' : 'out'))
        return true
      case 'zoom_reset':
        if (!tab.app) page.zoom(1)
        return true
    }
  }
  const pane = useRef<HTMLElement>(null)
  const onKeys = useEffectEvent((e: KeyboardEvent) => {
    const { target } = e
    if (e.isComposing || !(target instanceof Element)) return
    if (target !== document.body && !pane.current?.contains(target)) return
    const what = shortcutOf(e, isMac())
    if (!what || !shortcut(what, target === field.current)) return
    e.preventDefault()
    e.stopPropagation()
  })
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKeys(e)
    // Before the page hears of it.
    window.addEventListener('keydown', listen, true)
    return () => window.removeEventListener('keydown', listen, true)
  }, [])

  if (state.link === 'ended') return <Alone title={t.ended} />
  if (!desk) return <Alone title={state.link === 'lost' ? t.lost : t.loading} late news={state.link === 'lost'} />
  if (!desk.ready) return <NotReady of="browser" why={desk.why} problem={desk.problem} />

  const allowed = desk.agents.filter((a) => a.state !== null)
  const waitingWords = allowed.flatMap((a) => [
    ...(a.help ? [t.needs.help(a.name)] : []),
    ...(a.approvals.length ? [t.needs.approval(a.name)] : []),
  ])

  /** An agent asks over its own page, which keeps its size. A page the person is using would be covered where they press. */
  const overPage = !!tab && !!agent && !control && !blank
  const helpOf = (a: DeskAgent) =>
    a.help && a.state === 'on'
      ? [
          <HelpCard
            key={`${a.agentId}-help`}
            agent={{ ...a, help: a.help }}
            host={hostOf(newest(desk.tabs.filter((x) => x.lane === a.agentId))?.url ?? '')}
            busy={busy}
            over={overPage}
            onTake={() => steer(a, 'take')}
            onDismiss={() => steer(a, 'dismiss')}
          />,
        ]
      : []
  const asksOverPage = overPage ? allowed.flatMap(helpOf) : []

  const compact = coarse && narrow
  const tools =
    tabId !== null && !blank && toolsOpen ? (
      <DevTools
        key={tabId}
        log={logs.of(tabId)}
        ask={askTools}
        control={control}
        full={narrow}
        visible={linked && onScreen}
        onReload={() => live.go('reload')}
        onClose={() => showTools(false)}
      />
    ) : null
  const strip = { projectId, row, agents: desk.agents, shown: tabId, canAdd: !retired, actions }

  return (
    <section ref={pane} className="browser-pane" aria-label={t.label}>
      <div className="browser-main" data-agents={agent ? '' : undefined}>
        <p className="visually-hidden" role="status">
          {t.announced([agent ? statusOf(agent) : '', ...waitingWords].filter(Boolean))}
        </p>

        {compact ? null : <TabStrip {...strip} />}

        <div
          className="browser-tools"
          data-compact={compact || undefined}
          data-aina-on={agent ? 'agent-tab' : undefined}
        >
          {(tab ? control : !retired) && !compact ? (
            <>
              <IconButton label={t.back} title={t.back} disabled={!tab?.back} onClick={page.back}>
                <AinaIcon name="arrow-left" />
              </IconButton>
              <IconButton label={t.forward} title={t.forward} disabled={!tab?.forward} onClick={page.forward}>
                <AinaIcon name="arrow-right" />
              </IconButton>
              <IconButton
                label={tab?.loading ? t.stop : t.reload}
                title={tab?.loading ? t.stop : t.reload}
                disabled={!tab || blank}
                onClick={tab?.loading ? page.stop : page.reload}
              >
                {tab?.loading ? <AinaIcon name="close" /> : <AinaIcon name="restart" />}
              </IconButton>
            </>
          ) : null}
          <Omnibox
            key={tabId}
            projectId={projectId}
            tab={tab}
            editable={tab ? control : !retired}
            fresh={fresh !== null && fresh === tabId && !coarse}
            spins={compact}
            input={address}
            onGo={goTo}
            onOpen={open}
            onReload={page.reload}
            onLeave={toPage}
          />
          {control && coarse && !blank && !trouble ? (
            <IconButton label={t.keyboard} title={t.keyboard} onClick={() => field.current?.focus()}>
              <AinaIcon name="keyboard" />
            </IconButton>
          ) : null}
          {compact ? <TabList {...strip} /> : null}
          <MoreMenu
            tab={tab}
            pictures={{ choice: state.choice, pace: state.pace, onChoose: (choice) => live.choose(choice) }}
            control={control}
            compact={compact}
            keys={!coarse}
            canAdd={!retired}
            canClear={!retired}
            wide={control && narrow ? wideAnyway : null}
            toolsOpen={toolsOpen}
            trigger={more}
            page={page}
            onAdd={actions.add}
            onHistory={retired ? null : () => setHistoryOpen(true)}
            onTools={() => showTools(!toolsOpen)}
            onWide={setWideAnyway}
            onClear={() => setClearing(true)}
          />
        </div>

        {tab && agent ? (
          <AgentBar
            tab={tab}
            agent={agent}
            busy={busy}
            retired={retired}
            giveBack={giveBack}
            onControl={(to) => steer(agent, to)}
          />
        ) : null}

        <div className="browser-cards">
          {allowed.flatMap((a) => [
            ...(overPage ? [] : helpOf(a)),
            ...a.approvals.map((ap) => (
              <ApprovalCard
                key={ap.id}
                agent={a}
                approval={ap}
                app={desk.tabs.find((x) => x.id === ap.tab)?.app ?? null}
                busy={busy}
                shown={ap.tab === tabId}
                onSee={() => setPicked(ap.tab)}
                onDecide={(decision) =>
                  void run(async () => {
                    await api.call('browser.decide', { projectId, approvalId: ap.id, decision })
                    if (decision === 'take') setPicked(ap.tab)
                  })
                }
              />
            )),
          ])}
          {control && state.dialog ? (
            <DialogCard
              dialog={state.dialog}
              host={hostOf(tab?.url ?? '')}
              onAnswer={(accept, answer) => live.answer(accept, answer)}
            />
          ) : null}
          {control && state.chooser ? (
            <ChooserCard
              projectId={projectId}
              tab={state.chooser.tab}
              multiple={state.chooser.multiple}
              onDone={() => live.dropChooser()}
            />
          ) : null}
        </div>

        <div ref={setStage} className="browser-stage">
          {tab && !blank ? (
            <Stage
              live={live}
              state={state}
              title={tab.title}
              control={control}
              phone={phone}
              covered={trouble !== null}
              field={field}
              onLeave={() => (giveBack.current ?? address.current)?.focus()}
            />
          ) : retired ? (
            <p className="browser-over muted">{t.retired}</p>
          ) : (
            <NewTab
              key={tabId}
              projectId={projectId}
              suggests={!tab || control}
              onGo={(url) => void goTo(url)}
              onOpen={open}
            >
              {!tab || control ? (
                <TopSites projectId={projectId} version={places} onOpen={open} onHistory={() => setHistoryOpen(true)} />
              ) : null}
            </NewTab>
          )}
          {findOpen ? (
            <FindBar
              live={live}
              words={words}
              field={findField}
              step={findStep}
              onWords={setWords}
              onClose={() => {
                setFinding(null)
                toPage()
              }}
            />
          ) : null}
          {trouble ? <ErrorPage trouble={trouble} onRetry={control ? page.reload : null} /> : null}
          {tab && !blank && !trouble && !state.frame ? (
            <p className="browser-over muted" role="status">
              {!linked ? (
                t.lost
              ) : desk.running ? (
                <span className="late">{t.starting}</span>
              ) : (
                <Asleep onReopen={() => live.watch(tab.id)} />
              )}
            </p>
          ) : null}
          {/* The foot of the page: what agents ask, then the word that the browser is gone. Neither covers the other. */}
          <div className="browser-dock">
            {asksOverPage.length ? <div className="browser-asks">{asksOverPage}</div> : null}
            {tab && !blank && !trouble && state.frame && (!linked || !desk.running) ? (
              <p className="browser-over" data-veil="" role="status">
                {linked ? (
                  <>
                    {t.crashed}{' '}
                    <Button small onClick={() => live.watch(tab.id)}>
                      {t.reopen}
                    </Button>
                  </>
                ) : (
                  t.lost
                )}
              </p>
            ) : null}
          </div>
          {/* Over the page only: an agent's bar stays in reach. */}
          {narrow ? tools : null}
        </div>
        {narrow ? null : tools}
      </div>
      <PageMenu
        live={live}
        onOpen={(url, show) => void visit(url, { beside: tabId, show })}
        onInspect={() => showTools(true)}
        returnTo={() => (coarse ? null : field.current)}
      />
      <Wipe projectId={projectId} open={clearing} onClose={() => setClearing(false)} />
      <History projectId={projectId} open={historyOpen} onClose={closeHistory} onOpen={open} />
    </section>
  )
}

/** Opening the page wakes the browser, so this shows only for a moment unless that failed. */
function Asleep({ onReopen }: { onReopen: () => void }) {
  const [late, setLate] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), 6000)
    return () => clearTimeout(timer)
  }, [])
  return late ? (
    <Button small onClick={onReopen}>
      {t.reopen}
    </Button>
  ) : (
    <span className="late">{t.starting}</span>
  )
}

/** The page's size on this screen. null: a computer's usual size, drawn as small as it must be. */
function sizeFor(stage: HTMLElement, phone: boolean, wideAnyway: boolean): PageSize | null {
  if (wideAnyway) return null
  const sharp = devicePixelRatio > 1
  const { clientWidth, clientHeight } = stage
  if (phone) {
    const width = Math.max(320, clientWidth)
    return { width, height: Math.max(320, clientHeight), touch: true, sharp: true }
  }
  return {
    width: Math.min(2560, Math.max(320, clientWidth)),
    height: Math.min(1350, Math.max(200, clientHeight)),
    touch: false,
    sharp,
  }
}
