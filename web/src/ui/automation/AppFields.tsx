import { noAutofill } from '@aina/ui/no-autofill'
import type { ReactNode } from 'react'
import type { Project, TreeNode } from '../../domain'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'

const f = text.automation.form
const none: readonly TreeNode[] = []

/** The attributes and the message of a field of the form these are in. */
type InForm = {
  field: (name: string, hint?: boolean) => { id: string; name: string }
  problem: (name: string) => ReactNode
}

/** The apps an automation could run. */
export function useApps(project: Project): readonly TreeNode[] {
  const nodes = useWorkspace((s) => {
    const tree = s.trees[project.id]
    return tree?.status === 'ready' ? tree.nodes : none
  })
  return nodes.filter((n) => n.kind === 'app' && !n.pending)
}

/** Another app for an automation whose own was deleted. */
export function AppField({ apps, field, problem }: { apps: readonly TreeNode[] } & InForm) {
  const node = field('nodeId')
  return (
    <div className="aina-field">
      <label className="aina-label" htmlFor={node.id}>
        {f.app}
      </label>
      <select className="aina-input aina-select" required {...node}>
        {apps.map((n) => (
          <option key={n.id} value={n.id}>
            {n.title}
          </option>
        ))}
      </select>
      {problem('nodeId')}
    </div>
  )
}

/** The name that what a webhook receives has at the app. */
export function HookField({ hook, field, problem }: { hook: string | null } & InForm) {
  const name = field('hook', true)
  return (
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
  )
}
