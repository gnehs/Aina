import { AinaIcon, Button, IconButton } from '@aina/ui'
import './app/app.css'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { keepAppPage, keptAppPage, linkAnswered, navigate, useRoute } from '../../state/router'
import { getWorkspace, useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { copyText } from '../clipboard'
import { useDetails } from '../main/Details'
import { useNodeDetailsPage } from '../main/detailsPages'
import { useGiveMenuExtras } from '../main/detailsSlot'
import { detailsOpener } from '../overlays'
import { Alone } from './Alone'
import { AppWait } from './AppWait'
import { addressOf, frameAllow, frameMessage, frameSandbox, startOf } from './app/address'
import { needOf } from './app/connections-need'
import { InstallApp } from './app/InstallApp'
import { useLeave } from './app/Leave'
import { Published } from './app/Published'
import { OpenLink, useChoosing } from './app/parts'
import { Request } from './app/Request'
import { RewindDialog } from './app/Rewind'
import { reachedBy } from './app/reach'
import { isOffline, type Linked, linkedRequest, needsLook, requestIn, type Standing, standingOf } from './app/standing'
import { type Opened, type Page, pageAbove, useAppState, useOpened, type Version } from './app/store'

export { ahead } from './app/store'

const t = text.app
/** A frame that has said nothing for this long is taken not to be coming. */
const FRAME_TIMEOUT_MS = 15_000

/** The app itself, over all of the main area. Everything about it is in the details column (app/details.tsx). */
export default function View() {
  const opened = useOpened()
  return opened ? <Stage key={opened.store.nodeId} {...opened} /> : null
}

function Stage({ store, project, developer, owner }: Opened) {
  const { app, connections, failed, preview, firstLive, leftAlone, page, installing } = useAppState(store)
  const node = useWorkspace((s) => {
    const tree = s.trees[store.projectId]
    return tree?.status === 'ready' ? tree.nodes.find((n) => n.id === store.nodeId) : undefined
  })
  const title = node?.title ?? app?.title ?? ''
  const icon = node?.icon ?? null
  const revision = useWorkspace((s) => s.revision)
  const choosing = useChoosing(store)
  const details = useDetails()
  useNodeDetailsPage(
    useMemo(() => {
      if (!page) return null
      const above = pageAbove(page)
      const titles = { access: t.access.title, reach: t.reach.title, ...t.page }
      return {
        id: page,
        title: titles[page],
        back: above === 'dev' ? t.page.backToDev : above ? t.page.backToAutomation : text.details.back,
        onBack: () => store.say({ page: above }),
      }
    }, [page, store]),
    () => store.say({ page: null }),
  )
  const installable = !!app?.live
  useGiveMenuExtras(
    useMemo(
      () =>
        installable
          ? [{ icon: 'monitor-smartphone', label: t.install.press, run: () => store.say({ installing: true }) }]
          : [],
      [installable, store],
    ),
  )
  useEffect(() => {
    void revision
    void store.load()
  }, [store, revision])
  const route = useRoute()
  const ask = route.name === 'node' ? route.ask : undefined

  if (!app) {
    return (
      <div className="app-stage">
        {failed ? (
          <Alone title={t.loadFailed}>
            <Button onClick={() => void store.load()}>{t.retry}</Button>
          </Alone>
        ) : (
          <AppWait icon={icon} />
        )}
      </div>
    )
  }

  const src = addressOf(app, preview)
  const standing = standingOf(app, developer)
  const broken = developer && !app.building && app.latest !== null && !app.latest.ok
  const asked = owner ? requestIn(app) : undefined
  const linked =
    ask === undefined ? null : linkedRequest(app, ask, { archived: project.lifecycle === 'retired', owner })
  /** Straight to the page of the details that the words above the app are about. */
  const showDetails = (to: Page) => {
    store.say({ page: to })
    details.setOpen(true)
  }
  const openToOthers = () => {
    store.say({ firstLive: false })
    store.aim()
    showDetails('access')
  }

  /** The version there is a way back from is not live any more: its code is gone, what it wrote is not. */
  const wentBack = app.rewind && app.live?.number !== app.rewind.number ? app.rewind : null

  const need = needOf(connections, owner)

  /** The app asked for the document of a row. Only one in a database the version on screen declares is opened. */
  const openDoc = async (id: string, from: string) => {
    const version = preview ?? app.versions.find((v) => v.live)
    const declared = new Set<string>([...(version?.read ?? []), ...(version?.write ?? [])].map((n) => n.nodeId))
    const { projectId } = store
    const found = () => {
      const tree = getWorkspace().trees[projectId]
      return tree?.status === 'ready'
        ? tree.nodes.find((n) => n.id === id && n.row && n.parentId !== null && declared.has(n.parentId))
        : undefined
    }
    // The app may have made it a moment ago.
    if (!found()) await workspace.refreshTree(projectId)
    const doc = found()
    if (!doc) return
    keepAppPage(from)
    navigate({ name: 'node', projectId, nodeId: doc.id })
  }
  return (
    <div className="app-stage">
      {linked && ask !== undefined ? (
        <Bar words={linkedWords(linked, ask)}>
          <IconButton label={t.dismiss} onClick={linkAnswered}>
            <AinaIcon name="close" />
          </IconButton>
        </Bar>
      ) : null}
      {app.backendOff ? <Bar words={app.backendOff} /> : null}
      {need ? (
        <Bar words={need.words}>
          <Button small onClick={() => showDetails('reach')}>
            {need.press}
          </Button>
        </Bar>
      ) : null}
      {app.notice || asked?.requested ? (
        <div className="app-asks">
          {app.notice ? (
            <Published
              notice={app.notice}
              store={store}
              busy={choosing.busy}
              rewind={app.rewind}
              onBack={choosing.goBack}
              onTakeDown={choosing.takeDown}
            />
          ) : null}
          {asked?.requested ? (
            <Request
              asked={asked}
              app={app}
              previewing={preview?.buildId === asked.buildId}
              busy={choosing.busy}
              onPublish={() => choosing.publish(asked)}
              onPreview={(on) => store.show(on ? asked.buildId : null)}
              onIgnore={() => void choosing.ignore(asked)}
            />
          ) : null}
        </div>
      ) : null}
      {wentBack && owner && !app.notice && leftAlone !== wentBack.point ? (
        <Bar words={t.rewind.stillThere(wentBack.number)}>
          <Button small onClick={() => store.say({ rewinding: wentBack })}>
            {t.rewind.press}
          </Button>
          <IconButton label={t.dismiss} onClick={() => store.leaveAlone(wentBack.point)}>
            <AinaIcon name="close" />
          </IconButton>
        </Bar>
      ) : null}
      {preview && preview.buildId !== asked?.buildId ? (
        <Bar words={t.previewing(preview.number ?? 0)}>
          <Button small onClick={() => store.show(null)}>
            {app.live ? t.backToLive : t.endPreview}
          </Button>
        </Bar>
      ) : firstLive && app.live && app.access.level === 'private' ? (
        <Bar words={t.firstLive(app.live.number ?? 0, app.access.onlyYou)}>
          <Button small onClick={openToOthers}>
            {t.openToOthers}
          </Button>
          <IconButton label={t.dismiss} onClick={() => store.say({ firstLive: false })}>
            <AinaIcon name="close" />
          </IconButton>
        </Bar>
      ) : src && broken ? (
        <Bar
          words={
            needsLook(app) ? t.needsLook(app.live !== null) : isOffline(app) ? t.standing.offline : t.standing.failed
          }
        >
          <Button small onClick={() => showDetails('versions')}>
            {t.seeProblems}
          </Button>
        </Bar>
      ) : null}
      {src ? (
        // A new version and another preview are each a new frame, so nothing of the one before stays.
        <Frame
          // And when the owner opens a site or closes one, since its headers then differ.
          key={`${src} ${preview?.buildId ?? app.live?.buildId} ${reachedBy(app, preview ?? app.versions.find((v) => v.live) ?? null)}`}
          src={src}
          alone={preview ? src : startOf(src)}
          title={title}
          icon={icon}
          own={app.ownHosts ?? []}
          onDoc={(id, from) => void openDoc(id, from)}
        />
      ) : standing === 'template' ? (
        <Template project={project.name} title={title} auto={app.autoPublish} />
      ) : (
        <Nothing
          standing={standing ?? 'empty'}
          newest={developer ? app.versions[0] : undefined}
          // The card at the foot has the two buttons then.
          asked={asked !== undefined}
          broken={broken}
          oldLook={needsLook(app)}
          offline={isOffline(app)}
          owner={owner}
          busy={choosing.busy}
          onPublish={choosing.publish}
          onPreview={(v) => store.show(v.buildId)}
          onProblems={() => showDetails('versions')}
        />
      )}
      {choosing.dialogs}
      {owner ? <RewindDialog store={store} /> : null}
      {/* Here and not in the details: on a phone the drawer they are in closes first. */}
      {app.live ? (
        <InstallApp
          address={addressOf(app, null) ?? ''}
          link={app.access.link}
          open={installing}
          onClose={() => store.say({ installing: false })}
          onClosed={() => detailsOpener()?.focus()}
        />
      ) : null}
    </div>
  )
}

function linkedWords(linked: Linked, asked: number): string {
  switch (linked.state) {
    case 'replaced':
    case 'passed':
      return t.linked[linked.state](asked, linked.by)
    case 'unknown':
      return t.linked.unknown(asked, linked.by)
    case 'archived':
    case 'notOwner':
      return t.linked[linked.state]
    default:
      return t.linked[linked.state](asked)
  }
}

/** One line above the app, only when there is something to say. */
function Bar({ words, children }: { words: string; children?: ReactNode }) {
  return (
    <div className="app-bar" role="status">
      <p>{words}</p>
      {children ? <div className="app-actions">{children}</div> : null}
    </div>
  )
}

/** `alone`: where the same version opens by itself. */
function Frame(p: {
  src: string
  alone: string
  title: string
  icon: string | null
  own: readonly string[]
  onDoc: (id: string, from: string) => void
}) {
  const { src, title, own } = p
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [attempt, setAttempt] = useState(0)
  /** Where in the app its page is. The frame itself says so, and goes there again when it is put in anew. */
  const [path, setPath] = useState(() => {
    const kept = keptAppPage()
    return kept?.startsWith(src) ? kept : src
  })
  const frame = useRef<HTMLIFrameElement>(null)
  const at = useRef(path)
  const onDoc = useRef(p.onDoc)
  onDoc.current = p.onDoc
  const { ask, dialog } = useLeave(own, frame)
  const again = useCallback(() => {
    setPath(at.current)
    setState('loading')
    setAttempt((n) => n + 1)
  }, [])
  useEffect(() => {
    const heard = (e: MessageEvent) => {
      if (e.source === null || e.source !== frame.current?.contentWindow) return
      const said = frameMessage(e.data, src, location.href)
      if (!said) return
      if (said.aina === 'open') return ask(said.url)
      // Aina notices by itself, and asks them to log in where they are.
      if (said.aina === 'login') return
      if (said.aina === 'doc') {
        // Only while the person is pressing in the app: it may not take them anywhere by itself.
        const pressed = navigator.userActivation?.isActive && document.activeElement === frame.current
        if (pressed) onDoc.current(said.id, at.current)
        return
      }
      at.current = said.path
      if (said.aina === 'load') again()
    }
    window.addEventListener('message', heard)
    return () => window.removeEventListener('message', heard)
  }, [src, again, ask])
  useEffect(() => {
    if (state !== 'loading' || attempt < 0) return
    const timer = setTimeout(() => setState('failed'), FRAME_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [state, attempt])
  return (
    <div className="app-frame">
      <iframe
        key={attempt}
        ref={frame}
        src={path}
        title={title}
        sandbox={frameSandbox}
        allow={frameAllow}
        referrerPolicy="no-referrer"
        onLoad={() => setState('ready')}
      />
      {state === 'loading' ? (
        <div className="app-cover">
          <AppWait icon={p.icon} />
        </div>
      ) : state === 'failed' ? (
        <div className="app-cover">
          <Alone title={t.frameFailed}>
            <Button onClick={again}>{t.retry}</Button>
            <OpenLink href={p.alone}>{t.openInTab}</OpenLink>
          </Alone>
        </div>
      ) : null}
      {dialog}
    </div>
  )
}

/** Why there is no app to show, and what this person can do about it. */
function Nothing(p: {
  standing: Standing
  newest: Version | undefined
  asked: boolean
  broken: boolean
  /** What broke the build is that it still has the old look. */
  oldLook: boolean
  /** Nothing is wrong with the app: the packages it needs could not be fetched. */
  offline: boolean
  owner: boolean
  busy: boolean
  onPublish: (v: Version) => void
  onPreview: (v: Version) => void
  onProblems: () => void
}) {
  const { standing, newest, broken } = p
  const title =
    standing === 'ready'
      ? t.ready(newest?.number ?? 0)
      : t.standing[standing === 'failed' && p.offline ? 'offline' : standing]
  if (standing === 'building') {
    return (
      <Alone title={title} body={t.buildingBody}>
        <progress aria-label={title} />
      </Alone>
    )
  }
  // A version from before the build that failed is no news: only what was live once is offered again.
  const publish = p.owner && !p.asked && newest && standing !== 'failed' ? newest : null
  const failed = standing === 'failed' ? t.failedAsk : t.standing.failed
  const why = p.offline ? t.offlineRetry : p.oldLook ? t.needsLook(false) : failed
  return (
    <Alone title={title} body={broken ? why : null}>
      {publish ? (
        <Button variant="primary" disabled={p.busy} onClick={() => p.onPublish(publish)}>
          {t.publishOf(publish.number ?? 0)}
        </Button>
      ) : null}
      {broken ? <Button onClick={p.onProblems}>{t.seeProblems}</Button> : null}
      {newest?.previewUrl && !p.asked ? (
        <Button onClick={() => p.onPreview(newest)}>{t.previewOf(newest.number ?? 0)}</Button>
      ) : null}
    </Alone>
  )
}

/** Nobody has written it yet: the words to hand to an agent, which name the app. */
function Template({ project, title, auto }: { project: string; title: string; auto: boolean }) {
  const words = t.prompt(project, title)
  const [said, setSaid] = useState('')
  return (
    <Alone title={t.standing.template}>
      <blockquote className="app-prompt">{words}</blockquote>
      <Button
        variant="primary"
        onClick={async () => setSaid((await copyText(words)) === 'copied' ? t.promptCopied : text.agents.copyFailed)}
      >
        <AinaIcon name="copy" />
        {t.promptCopy}
      </Button>
      <p className="app-prompt-said" role="status">
        {said || t.promptBody(auto)}
      </p>
    </Alone>
  )
}
