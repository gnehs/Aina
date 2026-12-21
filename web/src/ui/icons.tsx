import { Database, FileQuestion, FileText, type LucideIcon, NotebookPen, Sheet, SquareKanban } from 'lucide-react'
import { isNodeKind, type Project } from '../domain'

const kindIcon: Record<string, LucideIcon> = { doc: FileText, sheet: Sheet, database: Database }

export const iconOfKind = (kind: string): LucideIcon =>
  isNodeKind(kind) ? (kindIcon[kind] ?? FileQuestion) : FileQuestion

/**
 * A node's icon: its emoji when it has one, otherwise its kind's drawn icon in the kind's color.
 * The default is never a grey emoji, which reads as a disabled row.
 */
export function NodeIcon({ kind, icon, size = 16 }: { kind: string; icon: string | null; size?: number }) {
  if (icon) {
    return (
      <span className="node-emoji" aria-hidden="true">
        {icon}
      </span>
    )
  }
  const Icon = iconOfKind(kind)
  return (
    <span className="node-glyph" data-kind={kind} aria-hidden="true">
      <Icon size={size} strokeWidth={1.75} />
    </span>
  )
}

export function ProjectIcon({ project, size = 16 }: { project: Project; size?: number }) {
  if (project.icon) {
    return (
      <span className="node-emoji" aria-hidden="true">
        {project.icon}
      </span>
    )
  }
  const Icon = project.flavor === 'notes' ? NotebookPen : SquareKanban
  return (
    <span className="node-glyph" data-kind={project.flavor === 'notes' ? 'notes' : 'project'} aria-hidden="true">
      <Icon size={size} strokeWidth={1.75} />
    </span>
  )
}
