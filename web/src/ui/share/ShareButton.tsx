import '../../styles/auth.css'
import '../../styles/sharing.css'
import { Users } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import type { Project } from '../../domain'
import { text } from '../../text'

const ShareDialog = lazy(() => import('./ShareDialog'))

/** The project page's entry to members and sharing. The dialog's code loads on first open. */
export function ShareButton({ project }: { project: Project }) {
  const [open, setOpen] = useState(false)
  const [wanted, setWanted] = useState(false)
  return (
    <>
      <button
        type="button"
        className="button small share-button"
        onClick={() => {
          setWanted(true)
          setOpen(true)
        }}
      >
        <Users size={14} strokeWidth={1.75} aria-hidden="true" />
        {text.share.open}
      </button>
      {wanted ? (
        <Suspense fallback={null}>
          <ShareDialog project={project} open={open} onOpenChange={setOpen} />
        </Suspense>
      ) : null}
    </>
  )
}

/** Who made a draft and the reason it gave, labelled as the agent's own words. */
export function DraftOrigin({ project }: { project: Project }) {
  const { draft } = project
  return draft ? <p>{text.draft.origin(text.agents.label(draft.agentName, draft.agentSystem), draft.reason)}</p> : null
}
