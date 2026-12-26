import { noAutofill } from '@aina/ui/no-autofill'
import type { Project, TreeNode } from '../../domain'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'

const f = text.automation.form
const none: readonly TreeNode[] = []

/** The apps an automation could run. */
export function useApps(project: Project): readonly TreeNode[] {
  const nodes = useWorkspace((s) => {
    const tree = s.trees[project.id]
    return tree?.status === 'ready' ? tree.nodes : none
  })
  return nodes.filter((n) => n.kind === 'app' && !n.pending)
}

/** Which app runs, and for a webhook the name what arrives has there. */
export function AppFields({
  apps,
  chosen,
  hook,
  webhook,
  field,
  problem,
}: {
  apps: readonly TreeNode[]
  chosen: string | null
  hook: string | null
  webhook: boolean
  /** The attributes and the message of a field of the form this is in. */
  field: (name: string, hint?: boolean) => { id: string; name: string }
  problem: (name: string) => React.ReactNode
}) {
  const [node, name] = [field('nodeId', true), field('hook', true)]
  return (
    <>
      <div className="aina-field">
        <label className="aina-label" htmlFor={node.id}>
          {f.app}
        </label>
        <select
          className="aina-input aina-select"
          required
          defaultValue={apps.some((n) => n.id === chosen) ? (chosen ?? '') : (apps[0]?.id ?? '')}
          {...node}
        >
          {apps.map((n) => (
            <option key={n.id} value={n.id}>
              {n.title}
            </option>
          ))}
        </select>
        <small className="aina-hint" id={`${node.id}-hint`}>
          {f.appHint(webhook)}
        </small>
        {problem('nodeId')}
      </div>
      {webhook ? (
        <div className="aina-field">
          <label className="aina-label" htmlFor={name.id}>
            {f.hook}
          </label>
          <input
            className="aina-input mono"
            required
            maxLength={63}
            {...noAutofill}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            defaultValue={hook ?? ''}
            placeholder="payments"
            {...name}
          />
          <small className="aina-hint" id={`${name.id}-hint`}>
            {f.hookHint}
          </small>
          {problem('hook')}
        </div>
      ) : null}
    </>
  )
}
