import './browser.css'
import { Trash2 } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { api } from '../../../api/client'
import type { ProjectId } from '../../../domain'
import { refreshBrowsers, useBrowserActivity } from '../../../state/browsers'
import { notify, reportFailure } from '../../../state/feedback'
import { useRoute } from '../../../state/router'
import { text } from '../../../text'
import { Confirm } from '../../share/parts'
import { type LiveView, useLive } from './live'
import { AgentList, Log } from './Side'

const t = text.browser

/** What the browser adds to the details column: which agents use it, what was done, and clearing it. */
export default function Details() {
  const route = useRoute()
  return route.name === 'node' ? <OfProject projectId={route.projectId} /> : null
}
function OfProject({ projectId }: { projectId: ProjectId }) {
  const live = useLive(projectId)
  return live ? <Body live={live} projectId={projectId} /> : null
}

function Body({ live, projectId }: { live: LiveView; projectId: ProjectId }) {
  const { desk, link } = useSyncExternalStore(live.subscribe, live.get)
  const others = useBrowserActivity(projectId)?.others ?? []
  const [busy, setBusy] = useState(false)
  const [wiping, setWiping] = useState(false)
  if (!desk?.ready || link === 'ended') return null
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
  const allowed = desk.agents.filter((a) => a.state !== null)
  return (
    <div className="browser-details">
      {others.length ? <p className="browser-note">{t.others(others)}</p> : null}
      {allowed.length ? (
        <>
          <h3 className="block-title">{t.agents}</h3>
          <AgentList
            agents={allowed}
            busy={busy}
            onControl={(a, to) => void run(() => api.call('browser.control', { projectId, agentId: a.agentId, to }))}
          />
        </>
      ) : null}
      <h3 className="block-title">{t.log}</h3>
      <Log desk={desk} />
      <div className="browser-foot">
        <p className="muted">{t.ownTabs}</p>
        <p className="muted">{t.fieldHint}</p>
        <p className="muted">{t.guardNote}</p>
        <button type="button" className="button small ghost" onClick={() => setWiping(true)}>
          <Trash2 size={15} strokeWidth={1.75} aria-hidden="true" />
          {t.wipe}
        </button>
      </div>
      <Confirm
        open={wiping}
        title={t.wipeTitle}
        body={t.wipeBody}
        confirm={t.wipe}
        danger
        onClose={() => setWiping(false)}
        onConfirm={() => {
          setWiping(false)
          void run(async () => {
            await api.call('browser.wipe', { projectId })
            notify(t.wiped, { type: 'success' })
          })
        }}
      />
    </div>
  )
}
