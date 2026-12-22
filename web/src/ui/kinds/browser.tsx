import './browser/browser.css'
import { isComposing } from '@ui-sdk/core'
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Hand,
  Keyboard,
  Monitor,
  Pause,
  Play,
  Plus,
  RotateCw,
  Smartphone,
  SquareTerminal,
  UserRound,
  X,
} from 'lucide-react'
import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type { DeskState } from '../../../../server/src/actions/browser'
import type { DevtoolsWant } from '../../../../server/src/browser/devtools-types'
import type { PageSize } from '../../../../server/src/browser/protocol'
import { api } from '../../api/client'
import type { ProjectId } from '../../domain'
import { refreshBrowsers } from '../../state/browsers'
import { reportFailure } from '../../state/feedback'
import { openSettings, useRoute } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { useMediaQuery } from '../hooks'
import { destination } from './browser/address'
import { ApprovalCard, ChooserCard, type DeskAgent, DialogCard, HelpCard } from './browser/Cards'
import { DevTools } from './browser/DevTools'
import { DevtoolsLogs } from './browser/devtools-log'
import { type LiveView, useLive } from './browser/live'
import { PageMenu } from './browser/PageMenu'
import { type ControlTo, statusOf } from './browser/Side'
import { Stage } from './browser/Stage'

const t = text.browser
type Tab = DeskState['tabs'][number]

/** Narrower than this, a page laid out for a computer is too small to read or press. */
const PHONE_STAGE = 600

export default function View() {
  const route = useRoute()
  const project = useWorkspace((s) =>
    route.name === 'node' ? s.projects.find((p) => p.id === route.projectId) : undefined,
  )
  if (route.name !== 'node' || !project) return null
  return <BrowserPane key={route.projectId} projectId={route.projectId} retired={project.lifecycle === 'retired'} />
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

function BrowserPane({ projectId, retired }: { projectId: ProjectId; retired: boolean }) {
  const live = useLive(projectId)
  if (!live) return null
  return <Pane live={live} projectId={projectId} retired={retired} />
}

/** The person's pick, else whatever needs them, else where an agent works, else the newest. */
function shownTab(desk: DeskState, picked: string | null): Tab | undefined {
  const of = (want: (a: DeskAgent) => boolean) => {
    const ids = new Set(desk.agents.filter(want).map((a) => a.agentId))
    return desk.tabs.findLast((x) => x.lane !== null && ids.has(x.lane))
  }
  const asked = desk.agents.flatMap((a) => a.approvals)[0]?.tab
  return (
    desk.tabs.find((x) => x.id === picked) ??
    desk.tabs.find((x) => x.id === asked) ??
    of((a) => a.help !== null || a.state === 'human') ??
    of((a) => a.acting) ??
    desk.tabs.at(-1)
  )
}

function Pane({ live, projectId, retired }: { live: LiveView; projectId: ProjectId; retired: boolean }) {
  const state = useSyncExternalStore(live.subscribe, live.get)
  const { desk } = state
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)
  const onScreen = useOnScreen()
  const coarse = useMediaQuery('(pointer: coarse)')
  const [stage, setStage] = useState<HTMLDivElement | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const giveBack = useRef<HTMLButtonElement>(null)

  const tab = desk && !adding ? shownTab(desk, picked) : undefined
  const agent = tab?.lane ? desk?.agents.find((a) => a.agentId === tab.lane) : undefined
  const control = !!tab && !retired && (tab.lane === null || agent?.state === 'human')
  const tabId = tab?.id ?? null
  const linked = state.link === 'open'

  useEffect(() => {
    if (linked) live.watch(onScreen ? tabId : null)
  }, [live, tabId, onScreen, linked])

  // Each tab has its own, as in any browser. Those of a tab that is not in front keep collecting.
  const [logs] = useState(() => new DevtoolsLogs(live))
  const [withTools, setWithTools] = useState<ReadonlySet<string>>(new Set())
  const toolsOpen = tabId !== null && withTools.has(tabId)
  const toolsButton = useRef<HTMLButtonElement>(null)
  const showTools = (open: boolean) => {
    if (tabId === null) return
    if (!open) {
      logs.close(tabId)
      if (document.activeElement?.closest('.devtools')) toolsButton.current?.focus()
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
    if (e.key !== 'F12' || tabId === null || !onScreen) return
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
    if (!linked || !control || tabId === null || !stage) return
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
  }, [live, linked, phone, wideAnyway, control, tabId, stage])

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
      const own = desk?.tabs.findLast((x) => x.lane === a.agentId)
      if (own && tab?.lane !== a.agentId) setPicked(own.id)
      setAdding(false)
    })
  const visit = (url: string, into: Tab | undefined, show = true) => {
    if (!show) setPicked(tabId)
    void run(async () => {
      const r = await api.call('browser.visit', { projectId, tab: into?.id ?? null, url })
      if (!show) return
      setPicked(r.tab)
      setAdding(false)
    })
  }

  if (state.link === 'ended') return <p className="browser-alone muted">{t.ended}</p>
  if (!desk) {
    return (
      <p className="browser-alone muted" role="status">
        <span className="late">{state.link === 'lost' ? t.lost : t.loading}</span>
      </p>
    )
  }
  if (!desk.ready) {
    return (
      <div className="browser-alone" role="status">
        <h2>{t.unavailable}</h2>
        <p className="muted">{desk.problem}</p>
      </div>
    )
  }

  const allowed = desk.agents.filter((a) => a.state !== null)
  const status = agent ? statusOf(agent) : t.status.own
  const hint =
    agent?.state === 'human'
      ? tab?.app
        ? t.statusHint.appHuman
        : t.statusHint.human
      : agent?.state === 'paused'
        ? t.statusHint.paused
        : null
  /** The developer tools, and what the person's own hand needs: in the bar over an agent's tab, beside the tabs over their own. */
  const handTools = (small: boolean) => {
    const look = small ? 'icon-button' : 'button small'
    const size = small ? 17 : 15
    const layout = wideAnyway ? t.phoneLayout : t.wideLayout
    const Layout = wideAnyway ? Smartphone : Monitor
    return (
      <>
        <button
          type="button"
          ref={toolsButton}
          className="icon-button"
          aria-label={t.devtools.label}
          title={t.devtools.open}
          aria-pressed={toolsOpen}
          onClick={() => showTools(!toolsOpen)}
        >
          <SquareTerminal size={17} strokeWidth={1.75} aria-hidden="true" />
        </button>
        {control && narrow ? (
          <button
            type="button"
            className={look}
            aria-label={small ? layout : undefined}
            title={small ? layout : undefined}
            onClick={() => setWideAnyway(!wideAnyway)}
          >
            <Layout size={size} strokeWidth={1.75} aria-hidden="true" />
            {small ? null : layout}
          </button>
        ) : null}
        {control && coarse ? (
          <button
            type="button"
            className={look}
            aria-label={small ? t.keyboard : undefined}
            title={small ? t.keyboard : undefined}
            onClick={() => field.current?.focus()}
          >
            <Keyboard size={size} strokeWidth={1.75} aria-hidden="true" />
            {small ? null : t.keyboard}
          </button>
        ) : null}
      </>
    )
  }
  const waitingWords = allowed.flatMap((a) => [
    ...(a.help ? [t.needs.help(a.name)] : []),
    ...(a.approvals.length ? [t.needs.approval(a.name)] : []),
  ])

  return (
    <section className="browser-pane" aria-label={t.label}>
      <div className="browser-main">
        <p className="visually-hidden" role="status">
          {[tab ? status : '', ...waitingWords].filter(Boolean).join('。')}
        </p>

        <Tabs
          tabs={desk.tabs}
          agents={desk.agents}
          shown={tabId}
          adding={adding}
          canAdd={!retired}
          onPick={(id) => {
            setPicked(id)
            setAdding(false)
          }}
          onAdd={() => setAdding(true)}
          onClose={(id) => void run(() => api.call('browser.close_tab', { projectId, tab: id }))}
          tools={tab?.lane === null ? handTools(true) : null}
        />

        <AddressBar
          key={tab ? `${tab.id} ${tab.url}` : 'new'}
          tab={tab}
          control={control}
          canOpen={!retired}
          busy={busy}
          fresh={adding}
          onGo={(url) => visit(url, tab)}
          onBack={() => live.send({ type: 'input', input: { type: 'go', to: 'back' } })}
          onForward={() => live.send({ type: 'input', input: { type: 'go', to: 'forward' } })}
          onReload={() => live.send({ type: 'input', input: { type: 'go', to: 'reload' } })}
        />

        {tab && tab.lane !== null ? (
          <div className="browser-bar" data-state={agent?.state} data-acting={agent?.acting || undefined}>
            <span className="browser-bar-icon" aria-hidden="true">
              {control ? <Hand size={17} strokeWidth={1.75} /> : <Bot size={17} strokeWidth={1.75} />}
            </span>
            <div className="browser-bar-text">
              <strong>{status}</strong>
              {tab.app && agent ? <span>{t.trying(tab.app, agent.name, control)}</span> : null}
              {hint ? <span className="muted">{hint}</span> : null}
            </div>
            <div className="browser-bar-actions">
              {handTools(false)}
              {agent?.state === 'on' ? (
                <button type="button" className="button small" disabled={busy} onClick={() => steer(agent, 'pause')}>
                  <Pause size={15} strokeWidth={1.75} aria-hidden="true" />
                  {t.pause}
                </button>
              ) : null}
              {agent?.state === 'paused' ? (
                <button type="button" className="button small" disabled={busy} onClick={() => steer(agent, 'resume')}>
                  <Play size={15} strokeWidth={1.75} aria-hidden="true" />
                  {t.resume}
                </button>
              ) : null}
              {agent && agent.state !== 'human' && !retired ? (
                <button
                  type="button"
                  className="button small"
                  disabled={busy}
                  aria-label={t.takeOf(agent.name)}
                  onClick={() => steer(agent, 'take')}
                >
                  <Hand size={15} strokeWidth={1.75} aria-hidden="true" />
                  {t.take}
                </button>
              ) : null}
              {agent?.state === 'human' ? (
                <button
                  type="button"
                  ref={giveBack}
                  className="button small primary"
                  disabled={busy}
                  aria-label={t.giveBackTo(agent.name)}
                  onClick={() => steer(agent, 'give_back')}
                >
                  {t.giveBack}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="browser-cards">
          {allowed.flatMap((a) => [
            ...(a.help && a.state === 'on'
              ? [
                  <HelpCard
                    key={`${a.agentId}-help`}
                    agent={{ ...a, help: a.help }}
                    busy={busy}
                    onTake={() => steer(a, 'take')}
                    onDismiss={() => steer(a, 'dismiss')}
                  />,
                ]
              : []),
            ...a.approvals.map((ap) => (
              <ApprovalCard
                key={ap.id}
                agent={a}
                approval={ap}
                busy={busy}
                shown={ap.tab === tabId}
                onSee={() => {
                  setPicked(ap.tab)
                  setAdding(false)
                }}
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
            <DialogCard dialog={state.dialog} onAnswer={(accept, answer) => live.answer(accept, answer)} />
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
          {tab ? (
            <Stage
              live={live}
              state={state}
              title={tab.title}
              control={control}
              phone={phone}
              field={field}
              onLeave={() => (giveBack.current ?? document.getElementById('browser-address'))?.focus()}
            />
          ) : (
            <Empty retired={retired} anyAllowed={allowed.length > 0} />
          )}
          {tab && !state.frame ? (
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
          {tab && state.frame && (!linked || !desk.running) ? (
            <p className="browser-over" data-veil="" role="status">
              {linked ? (
                <>
                  {t.crashed}{' '}
                  <button type="button" className="button small" onClick={() => live.watch(tab.id)}>
                    {t.reopen}
                  </button>
                </>
              ) : (
                t.lost
              )}
            </p>
          ) : null}
        </div>
        {tabId !== null && toolsOpen ? (
          <DevTools
            key={tabId}
            log={logs.of(tabId)}
            ask={askTools}
            control={control}
            full={narrow}
            visible={linked && onScreen}
            onReload={() => live.send({ type: 'input', input: { type: 'go', to: 'reload' } })}
            onClose={() => showTools(false)}
          />
        ) : null}
      </div>
      <PageMenu
        live={live}
        onOpen={(url, show) => visit(url, undefined, show)}
        onInspect={() => showTools(true)}
        returnTo={() => (coarse ? null : field.current)}
      />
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
    <button type="button" className="button small" onClick={onReopen}>
      {t.reopen}
    </button>
  ) : (
    <span className="late">{t.starting}</span>
  )
}

/** The row scrolls, and the buttons beside it can leave room for little more than one tab. */
const reveal = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest', inline: 'nearest' })

function Tabs({
  tabs,
  agents,
  shown,
  adding,
  canAdd,
  onPick,
  onAdd,
  onClose,
  tools,
}: {
  tools: ReactNode
  tabs: readonly Tab[]
  agents: readonly DeskAgent[]
  shown: string | null
  adding: boolean
  canAdd: boolean
  onPick: (id: string) => void
  onAdd: () => void
  onClose: (id: string) => void
}) {
  const names = useMemo(() => new Map(agents.map((a) => [a.agentId as string, a])), [agents])
  if (tabs.length === 0) return null
  return (
    <nav className="browser-tabs" aria-label={t.tabs}>
      <ul>
        {tabs.map((x) => {
          const owner = x.lane === null ? null : names.get(x.lane)
          const title = x.title || t.untitled
          return (
            <li
              key={x.id}
              ref={x.id === shown ? reveal : undefined}
              className="browser-tab"
              data-shown={x.id === shown || undefined}
            >
              <button
                type="button"
                className="browser-tab-pick"
                aria-current={x.id === shown ? 'true' : undefined}
                title={title}
                onClick={() => onPick(x.id)}
              >
                {owner ? (
                  <Bot size={14} strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <UserRound size={14} strokeWidth={1.75} aria-hidden="true" />
                )}
                <span className="browser-tab-title">{title}</span>
                <span className="browser-tab-owner">{owner ? owner.name : t.mine}</span>
              </button>
              <button
                type="button"
                className="icon-button small"
                aria-label={t.closeTab(title)}
                onClick={() => onClose(x.id)}
              >
                <X size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </li>
          )
        })}
      </ul>
      {canAdd ? (
        <button
          type="button"
          className="icon-button"
          aria-label={t.newTab}
          title={t.newTab}
          aria-pressed={adding}
          onClick={onAdd}
        >
          <Plus size={17} strokeWidth={1.75} aria-hidden="true" />
        </button>
      ) : null}
      <div className="browser-tab-tools">{tools}</div>
    </nav>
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

function AddressBar({
  tab,
  control,
  canOpen,
  busy,
  fresh,
  onGo,
  onBack,
  onForward,
  onReload,
}: {
  tab: Tab | undefined
  control: boolean
  canOpen: boolean
  busy: boolean
  /** The person just asked for a new tab. */
  fresh: boolean
  onGo: (url: string) => void
  onBack: () => void
  onForward: () => void
  onReload: () => void
}) {
  const [value, setValue] = useState(tab?.url ?? '')
  const editable = tab ? control : canOpen
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const typed = value.trim()
    if (typed && editable) onGo(destination(typed))
  }
  return (
    <form className="browser-address" onSubmit={submit}>
      {tab && control ? (
        <>
          <button type="button" className="icon-button" aria-label={t.back} title={t.back} onClick={onBack}>
            <ArrowLeft size={17} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button type="button" className="icon-button" aria-label={t.forward} title={t.forward} onClick={onForward}>
            <ArrowRight size={17} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <button type="button" className="icon-button" aria-label={t.reload} title={t.reload} onClick={onReload}>
            <RotateCw size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </>
      ) : null}
      <input
        id="browser-address"
        className="input"
        type="text"
        inputMode="url"
        enterKeyHint="go"
        autoCapitalize="off"
        autoComplete="off"
        spellCheck={false}
        aria-label={t.address}
        placeholder={t.addressHint}
        value={value}
        readOnly={!editable}
        // biome-ignore lint/a11y/noAutofocus: the person just pressed "new tab"
        autoFocus={fresh}
        onChange={(e) => setValue(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && isComposing(e)) e.preventDefault()
        }}
      />
      {editable ? (
        <button type="submit" className="button" disabled={busy || !value.trim()}>
          {t.go}
        </button>
      ) : null}
    </form>
  )
}

function Empty({ retired, anyAllowed }: { retired: boolean; anyAllowed: boolean }) {
  return (
    <div className="browser-empty">
      <h2>{t.emptyTitle}</h2>
      <p>{retired ? t.retired : t.emptyBody}</p>
      {anyAllowed || retired ? null : (
        <p>
          {t.emptyNoAgent}{' '}
          <button type="button" className="link-button" onClick={() => openSettings('agents')}>
            {t.openSettings}
          </button>
        </p>
      )}
      <p className="muted">{t.ownOnly}</p>
    </div>
  )
}
