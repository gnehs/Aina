import { Button } from '@aina/ui'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { ProjectIcon } from '../icons'
import { setPanel } from '../overlays'
import { EmptyHero } from './EmptyHero'

/** Home when there is no project to open. Once somebody adds the person to one, home opens it. */
export function NoProjects() {
  const none = useWorkspace((s) => s.projects.length === 0)
  return (
    <EmptyHero
      icon={<ProjectIcon project={{ icon: null }} size={26} />}
      title={none ? text.main.noProjects : text.main.noneActive}
      body={none ? text.main.noProjectsBody : text.main.noneActiveBody}
    >
      <Button variant="primary" onClick={() => setPanel('newProject', true)}>
        {none ? text.main.createFirst : text.sidebar.newProject}
      </Button>
    </EmptyHero>
  )
}
