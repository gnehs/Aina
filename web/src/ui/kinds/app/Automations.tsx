/**
 * The 「自動化和日誌」 page of an APP's details, and the page of one automation under it: what runs the app by
 * itself, and what its server did (docs/decisions/91).
 */
import { AinaIcon, Button, Loading } from '@aina/ui'
import { useState } from 'react'
import { api } from '../../../api/client'
import { isReadOnly, type Project } from '../../../domain'
import { reportFailure } from '../../../state/feedback'
import { text } from '../../../text'
import type { FormDialogProps } from '../../automation/FormDialog'
import { type Automations, appOf, type Trigger, useListing } from '../../automation/listing'
import { TriggerDetails } from '../../automation/TriggerDetails'
import { TriggerRow } from '../../automation/TriggerRow'
import { DetailsAction } from '../../main/Details'
import { chunk } from '../../OnDemand'
import { OnOpen } from '../../OnOpen'
import type { LogsProps } from './Logs'
import { type AppStore, type Page, useAppState } from './store'

const t = text.automation

const logsDialog = chunk<LogsProps>(() => import('./Logs'))
const formDialog = chunk<FormDialogProps>(() => import('../../automation/FormDialog'))

type AppAutomations = Automations & {
  /** Those that run this app. */
  readonly triggers: readonly Trigger[]
  /** They have been read, so what is not among them is not there. */
  readonly ready: boolean
  /** Some version has a server. */
  readonly server: boolean
  /** Whether there is a page about them: something could run by itself, or is set to. */
  readonly shown: boolean
}

export function useAppAutomations(store: AppStore, developer: boolean): AppAutomations {
  const { app } = useAppState(store)
  const all = useListing(store.projectId, developer)
  const { listing } = all
  const ready = listing !== null && listing !== 'failed'
  const triggers = ready ? listing.triggers.filter((v) => appOf(v) === store.nodeId) : []
  const server = app?.versions.some((v) => v.server) ?? false
  return { ...all, triggers, ready, server, shown: developer && (server || triggers.length > 0) }
}

export function AutomationPages({
  store,
  project,
  automations,
  page,
  go,
}: {
  store: AppStore
  project: Project
  automations: AppAutomations
  page: 'automation' | 'trigger'
  go: (page: Page) => void
}) {
  const { trigger: chosen } = useAppState(store)
  const { triggers, act, busy, load } = automations
  const [editing, setEditing] = useState<Trigger | 'new' | null>(null)
  const readOnly = isReadOnly(project)
  const found = triggers.find((v) => v.id === chosen)
  const open = (trigger: string) => {
    store.say({ trigger })
    go('trigger')
  }
  const closed = (saved: string | null) => {
    setEditing(null)
    // Read first: a page about one that is not in the list would close again.
    if (saved) load().then(() => page === 'automation' && open(saved), reportFailure)
  }
  return (
    <>
      {page === 'automation' ? (
        <List
          store={store}
          project={project}
          automations={automations}
          readOnly={readOnly}
          onOpen={open}
          onAdd={() => setEditing('new')}
        />
      ) : found ? (
        <>
          <h3 className="app-version-name">{found.name}</h3>
          <TriggerDetails
            key={found.id}
            project={project}
            trigger={found}
            act={act}
            busy={busy}
            readOnly={readOnly}
            onEdit={() => setEditing(found)}
          />
        </>
      ) : (
        <Loading of="list" count={3}>
          {text.main.loading}
        </Loading>
      )}
      <OnOpen
        of={formDialog}
        open={editing !== null}
        props={{ project, app: store.nodeId, editing, onClose: closed }}
        onClose={() => setEditing(null)}
      />
    </>
  )
}

function List({
  store,
  project,
  automations: { listing, start, triggers, act, busy, server },
  readOnly,
  onOpen,
  onAdd,
}: {
  store: AppStore
  project: Project
  automations: AppAutomations
  readOnly: boolean
  onOpen: (id: string) => void
  onAdd: () => void
}) {
  const { trigger: chosen } = useAppState(store)
  /** What the app's server did. Nothing of it is read before it is asked for. */
  const [logs, setLogs] = useState(false)
  return (
    <>
      {listing === null ? (
        <Loading of="list" count={2}>
          {text.main.loading}
        </Loading>
      ) : listing === 'failed' ? (
        <div>
          <p role="status">{t.loadFailed}</p>
          <Button small onClick={start}>
            {t.tryAgain}
          </Button>
        </div>
      ) : (
        <section className="app-automations" aria-label={t.title}>
          {readOnly || listing.paused ? (
            <div className="aina-notice" data-tone="neutral">
              <p>{readOnly ? t.readOnly : t.allPaused}</p>
              {readOnly ? null : (
                <Button
                  small
                  disabled={busy}
                  onClick={() =>
                    void act(
                      () => api.call('automation.pause_all', { projectId: project.id, paused: false }),
                      t.resumedAll,
                    )
                  }
                >
                  {t.resumeAll}
                </Button>
              )}
            </div>
          ) : null}
          {triggers.length ? (
            <ul className="automation-list" aria-label={t.title}>
              {triggers.map((trigger) => (
                <TriggerRow
                  key={trigger.id}
                  project={project}
                  trigger={trigger}
                  inApp
                  name={
                    <button
                      type="button"
                      className="automation-name"
                      // Where the focus returns to from its page.
                      data-row={trigger.id === chosen ? 'trigger' : undefined}
                      onClick={() => onOpen(trigger.id)}
                    >
                      {trigger.name}
                    </button>
                  }
                  act={act}
                  busy={busy}
                  readOnly={readOnly}
                />
              ))}
            </ul>
          ) : (
            <p className="muted">{t.empty}</p>
          )}
          {readOnly ? null : (
            <Button small onClick={onAdd}>
              <AinaIcon name="add" />
              {t.add}
            </Button>
          )}
        </section>
      )}
      {server ? (
        <ul className="details-actions">
          <DetailsAction
            icon={<AinaIcon name="document-text" />}
            label={text.app.logs.title}
            more
            onPress={() => setLogs(true)}
          />
        </ul>
      ) : null}
      <OnOpen
        of={logsDialog}
        open={logs}
        props={{ projectId: store.projectId, nodeId: store.nodeId, open: logs, onClose: () => setLogs(false) }}
        onClose={() => setLogs(false)}
      />
    </>
  )
}
