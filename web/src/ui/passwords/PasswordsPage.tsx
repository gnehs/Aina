import '../../styles/passwords.css'
import { can } from '../../domain'
import { useRoute } from '../../state/router'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { EmptyHero } from '../main/EmptyHero'
import { PasswordManager } from './PasswordManager'

/** A project's logins and keys, for those who may see its automations. */
export default function PasswordsPage() {
  const route = useRoute()
  const project = useWorkspace((s) =>
    route.name === 'passwords' ? s.projects.find((p) => p.id === route.projectId) : null,
  )
  if (!project) return null
  return (
    <div className="main-scroll">
      {can(project, 'develop') ? (
        <article className="page" aria-labelledby="page-title">
          <h1 id="page-title" className="page-title passwords-title">
            {text.secrets.title}
          </h1>
          <PasswordManager key={project.id} of={project} />
        </article>
      ) : (
        <EmptyHero title={text.main.notFound} body={text.main.notFoundBody} />
      )}
    </div>
  )
}
