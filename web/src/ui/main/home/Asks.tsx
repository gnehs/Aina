import { Button } from '@aina/ui'
import { useEffect, useState } from 'react'
import { can, isReadOnly, type NodeId, type Project, type TreeNode } from '../../../domain'
import { useBrowserActivity } from '../../../state/browsers'
import { navigate } from '../../../state/router'
import { useWorkspace } from '../../../state/workspace'
import { text } from '../../../text'
import { useChoosing } from '../../kinds/app/parts'
import { Request } from '../../kinds/app/Request'
import { requestIn } from '../../kinds/app/standing'
import { ahead, storeOf, useAppState } from '../../kinds/app/store'
import { AgentAvatar, Ask, faceOf } from '../../parts'
import { changeLifecycle } from '../../sidebar/RowMenu'
import { readApp } from './read'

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
  if (!draft && !apps.length && !(needs.length && page)) return null
  return (
    <div className="asks">
      {draft ? <DraftAsk project={project} draft={draft} /> : null}
      {apps.map((n) => (
        <AppAsk key={n.id} node={n} />
      ))}
      {page
        ? needs.map((n) => (
            <Ask
              key={n.id}
              avatar={<AgentAvatar agent={n.agent} size={SIZE} beside />}
              title={text.browser.needs[n.kind](n.agent.name)}
              actions={
                <Button onClick={() => navigate({ name: 'node', projectId: project.id, nodeId: page.id })}>
                  {text.browser.goSee}
                </Button>
              }
            >
              {text.main.said(n.message)}
            </Ask>
          ))
        : null}
    </div>
  )
}

function DraftAsk({ project, draft }: { project: Project; draft: NonNullable<Project['draft']> }) {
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

/** The apps an agent asked the owner to put live. */
function useAskingApps(project: Project, nodes: readonly TreeNode[], stamp: string): readonly TreeNode[] {
  const [asking, setAsking] = useState<ReadonlySet<NodeId>>(new Set())
  const decides = can(project, 'owner') && !isReadOnly(project)
  const apps = decides ? nodes.filter((n) => n.kind === 'app' && !n.pending).slice(0, MOST) : []
  const key = apps.map((n) => n.id).join()

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the nodes
  useEffect(() => {
    if (!apps.length) return setAsking(new Set())
    let live = true
    const look = async (at: string) => {
      const found = await Promise.all(apps.map((n) => readApp(n, at)))
      if (!live) return
      setAsking(new Set(apps.filter((_, i) => found[i] && requestIn(found[i])).map((n) => n.id)))
    }
    void look(stamp)
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void look(`${stamp} ${Date.now()}`)
    }, AGAIN_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [key, stamp])

  return apps.filter((n) => asking.has(n.id))
}

function AppAsk({ node }: { node: TreeNode }) {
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
            store.openWith(asked.buildId)
            navigate({ name: 'node', projectId: node.projectId, nodeId: node.id })
          }}
          onIgnore={() => void choosing.ignore(asked)}
        />
      ) : null}
      {choosing.dialogs}
    </>
  )
}
