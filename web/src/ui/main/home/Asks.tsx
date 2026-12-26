import { Button } from '@aina/ui'
import { useEffect, useState } from 'react'
import type { AgentFace } from '../../../../../server/src/core/avatar'
import { can, isReadOnly, type NodeId, type Project, type TreeNode } from '../../../domain'
import { useBrowserActivity } from '../../../state/browsers'
import { navigate } from '../../../state/router'
import { useWorkspace } from '../../../state/workspace'
import { text } from '../../../text'
import { needsOf } from '../../kinds/app/connections-need'
import { Needs } from '../../kinds/app/Needs'
import { useChoosing } from '../../kinds/app/parts'
import { Request } from '../../kinds/app/Request'
import { requestIn } from '../../kinds/app/standing'
import { ahead, storeOf, useAppState } from '../../kinds/app/store'
import { AgentAvatar, Ask, faceOf } from '../../parts'
import { changeLifecycle } from '../../sidebar/RowMenu'
import { readApp, readConnections } from './read'

const SIZE = 40
/** How long an agent's question may wait for somebody who is looking at the page. */
const AGAIN_MS = 15_000
/** More apps than this are asked about on their own pages only. */
const MOST = 20

/** What waits for this person to say yes, at the top of the project's own page. Nothing while nothing does. */
export default function Asks({
  project,
  nodes,
  stamp,
}: {
  project: Project
  nodes: readonly TreeNode[]
  stamp: string
}) {
  const apps = useAskingApps(project, nodes, stamp)
  const needs = useBrowserActivity(project.id)?.needs ?? []
  const page = nodes.find((n) => n.kind === 'browser')
  const draft = project.lifecycle === 'draft' && project.draft
  if (!draft && !apps.publish.length && !apps.connect.length && !(needs.length && page)) return null
  return (
    <div className="asks">
      {draft ? <DraftAsk project={project} draft={draft} /> : null}
      {apps.publish.map((n) => (
        <AppAsk key={n.id} node={n} />
      ))}
      {apps.connect.map((n) => (
        <Needs key={n.id} node={n} project={project} />
      ))}
      {page
        ? needs.map((n) => (
            <BrowserAsk
              key={n.id}
              need={n}
              onSee={() => navigate({ name: 'node', projectId: project.id, nodeId: page.id })}
            />
          ))
        : null}
    </div>
  )
}

/** An agent waits in the browser. Its screen has to be seen to answer, so this only leads there. */
export function BrowserAsk({
  need,
  onSee,
}: {
  need: { readonly agent: AgentFace; readonly kind: 'approval' | 'help'; readonly message: string }
  onSee: () => void
}) {
  return (
    <Ask
      avatar={<AgentAvatar agent={need.agent} size={SIZE} beside />}
      title={text.browser.needs[need.kind](need.agent.name)}
      actions={<Button onClick={onSee}>{text.browser.goSee}</Button>}
    >
      {text.main.said(need.message)}
    </Ask>
  )
}

export function DraftAsk({ project, draft }: { project: Project; draft: NonNullable<Project['draft']> }) {
  const { agentName: name, agentSystem, reason, ...picture } = draft
  const me = useWorkspace((s) => s.me)
  return (
    <Ask
      avatar={
        // Until somebody keeps it, nobody else sees it: it is theirs.
        project.createdByAgent && me ? (
          <AgentAvatar agent={{ ...picture, id: project.createdByAgent, name, owner: faceOf(me) }} size={SIZE} beside />
        ) : null
      }
      title={text.draft.made(text.agents.label(name, agentSystem))}
      actions={
        can(project, 'owner') ? (
          <Button variant="primary" onClick={() => void changeLifecycle(project, 'active')}>
            {text.projectMenu.keepDraft}
          </Button>
        ) : null
      }
    >
      {reason ? <p>{text.main.said(reason)}</p> : null}
      <p>{text.main.draftNotice}</p>
    </Ask>
  )
}

type Asking = { readonly publish: ReadonlySet<NodeId>; readonly connect: ReadonlySet<NodeId> }
const nobody: Asking = { publish: new Set(), connect: new Set() }

/** The apps an agent asked the owner to put live, and those that wait for this person to connect something. */
function useAskingApps(project: Project, nodes: readonly TreeNode[], stamp: string) {
  const [asking, setAsking] = useState(nobody)
  const owner = can(project, 'owner')
  const apps = isReadOnly(project) ? [] : nodes.filter((n) => n.kind === 'app' && !n.pending).slice(0, MOST)
  const key = apps.map((n) => n.id).join()

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the nodes
  useEffect(() => {
    if (!apps.length) return setAsking(nobody)
    let live = true
    const look = async (at: string) => {
      const found = await Promise.all(
        apps.map(async (n) => {
          const app = await readApp(n, at)
          const connections = app?.connects ? await readConnections(n) : null
          return { publish: owner && !!app && !!requestIn(app), connect: needsOf(connections, owner).length > 0 }
        }),
      )
      if (!live) return
      const those = (what: keyof Asking) => new Set(apps.filter((_, i) => found[i]?.[what]).map((n) => n.id))
      setAsking({ publish: those('publish'), connect: those('connect') })
    }
    void look(stamp)
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void look(`${stamp} ${Date.now()}`)
    }, AGAIN_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [key, stamp, owner])

  return {
    publish: apps.filter((n) => asking.publish.has(n.id)),
    connect: apps.filter((n) => asking.connect.has(n.id)),
  }
}

export function AppAsk({ node }: { node: Pick<TreeNode, 'projectId' | 'id' | 'title'> }) {
  const store = storeOf(node.projectId, node.id)
  const { app } = useAppState(store)
  const choosing = useChoosing(store)
  useEffect(() => ahead(node.projectId, node.id), [node.projectId, node.id])
  const asked = app && requestIn(app)
  return (
    <>
      {asked ? (
        <Request
          asked={asked}
          app={app}
          name={node.title}
          previewing={false}
          busy={choosing.busy}
          onPublish={() => choosing.publish(asked)}
          onPreview={() => {
            // Its own page shows it, under the same question.
            store.openWith({ preview: asked.buildId })
            navigate({ name: 'node', projectId: node.projectId, nodeId: node.id })
          }}
          onIgnore={() => void choosing.ignore(asked)}
        />
      ) : null}
      {choosing.dialogs}
    </>
  )
}
