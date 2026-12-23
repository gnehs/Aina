import { baseOf } from '../../state/files'
import { type FilesRoute, filesRoute, hrefOf, navigate } from '../../state/router'
import { text } from '../../text'

export function FileCrumbs({ route }: { route: FilesRoute }) {
  const parts = route.folder.split('/').filter(Boolean)
  const steps = ['', ...parts.map((_, i) => parts.slice(0, i + 1).join('/'))].map((folder) => ({
    to: filesRoute(route.projectId, folder),
    label: folder ? baseOf(folder) : text.files.title,
  }))
  if (route.trash) steps.push({ to: filesRoute(route.projectId, '', { trash: true }), label: text.files.trash })
  return steps.map(({ to, label }, i) => {
    const last = i === steps.length - 1
    return (
      <li key={hrefOf(to)} className={last ? undefined : i === steps.length - 2 ? 'crumb-up' : 'crumb-mid'}>
        {last ? (
          <span aria-current="page">{label}</span>
        ) : (
          <a
            href={hrefOf(to)}
            onClick={(e) => {
              e.preventDefault()
              navigate(to)
            }}
          >
            {label}
          </a>
        )}
      </li>
    )
  })
}
