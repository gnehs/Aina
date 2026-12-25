import { Checkbox, RadioGroup } from '@aina/ui'
import type { Project, ProjectId } from '../../domain'
import { text } from '../../text'
import { ProjectIcon } from '../icons'

const t = text.secrets

/** null: for every project of the person's, as an item of their own. */
export type Chosen = ReadonlySet<ProjectId> | null

/** Where a new item goes: to the person for all their projects, or to some projects, a separate one in each. */
export function ProjectChoice({
  projects,
  chosen,
  onChange,
}: {
  projects: readonly Project[]
  chosen: Chosen
  onChange: (chosen: Chosen) => void
}) {
  return (
    <div className="secret-projects">
      <RadioGroup<'all' | 'some'>
        label={t.projects}
        value={chosen ? 'some' : 'all'}
        onChange={(v) => onChange(v === 'some' ? new Set() : null)}
        options={[
          { value: 'all', label: t.allProjects, hint: t.allProjectsHint },
          { value: 'some', label: t.someProjects, hint: t.someProjectsHint },
        ]}
      />
      {chosen ? (
        <ul aria-label={t.someProjects}>
          {projects.map((p, i) => (
            <li key={p.id}>
              <Checkbox
                // The browser says it at the first one, and holds the form back until one is ticked.
                ref={i === 0 ? (box) => box?.setCustomValidity(chosen.size ? '' : t.pickProject) : undefined}
                checked={chosen.has(p.id)}
                onChange={(e) => {
                  const next = new Set(chosen)
                  if (e.currentTarget.checked) next.add(p.id)
                  else next.delete(p.id)
                  onChange(next)
                }}
              >
                <span className="secret-project">
                  <ProjectIcon project={p} size={16} />
                  <span>{p.name}</span>
                </span>
              </Checkbox>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
