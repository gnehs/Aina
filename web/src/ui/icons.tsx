import { FileQuestion } from 'lucide-react'
import type { ComponentType } from 'react'
import { isNodeKind, type Project } from '../domain'
import solar from '../icons/solar.svg'

type GlyphProps = { size?: number; strokeWidth?: number; className?: string }
type Glyph = ComponentType<GlyphProps>

/** The defaults are drawn in the page: the tree must not wait for the file with all the others. */
function Drawn({ size = 16, className, d }: GlyphProps & { d: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d={d} fillRule="evenodd" />
    </svg>
  )
}

/* Solar Icons (bold): document-text, sheet, database, window-frame, compass, programming, notebook, kanban-square. */
const DocGlyph = (p: GlyphProps) => (
  <Drawn
    {...p}
    d="M4.17 3.17C3 4.34 3 6.23 3 10V14C3 17.77 3 19.66 4.17 20.83C5.34 22 7.23 22 11 22H13C16.77 22 18.66 22 19.83 20.83C21 19.66 21 17.77 21 14V10C21 6.23 21 4.34 19.83 3.17C18.66 2 16.77 2 13 2H11C7.23 2 5.34 2 4.17 3.17ZM7.25 8C7.25 7.59 7.59 7.25 8 7.25H16C16.41 7.25 16.75 7.59 16.75 8C16.75 8.41 16.41 8.75 16 8.75H8C7.59 8.75 7.25 8.41 7.25 8ZM7.25 12C7.25 11.59 7.59 11.25 8 11.25H16C16.41 11.25 16.75 11.59 16.75 12C16.75 12.41 16.41 12.75 16 12.75H8C7.59 12.75 7.25 12.41 7.25 12ZM8 15.25C7.59 15.25 7.25 15.59 7.25 16C7.25 16.41 7.59 16.75 8 16.75H13C13.41 16.75 13.75 16.41 13.75 16C13.75 15.59 13.41 15.25 13 15.25H8Z"
  />
)
const SheetGlyph = (p: GlyphProps) => (
  <Drawn
    {...p}
    d="M14.58 21.98C13.81 22 12.95 22 12 22C11.05 22 10.19 22 9.42 21.98V16.08H14.58V21.98ZM7.92 21.94C5.77 21.82 4.43 21.5 3.46 20.54C2.5 19.57 2.17 18.23 2.06 16.08H7.92V21.94ZM21.94 16.08C21.82 18.23 21.5 19.57 20.54 20.54C19.57 21.5 18.23 21.82 16.08 21.94V16.08H21.94ZM7.92 14.58H2.02C2 13.81 2 12.95 2 12C2 11.05 2 10.19 2.02 9.42H7.92V14.58ZM14.58 14.58H9.42V9.42H14.58V14.58ZM21.98 9.42C22 10.19 22 11.05 22 12C22 12.95 22 13.81 21.98 14.58H16.08V9.42H21.98ZM12 2C16.71 2 19.07 2 20.54 3.46C21.5 4.43 21.82 5.77 21.94 7.92H2.06C2.18 5.77 2.5 4.43 3.46 3.46C4.93 2 7.29 2 12 2Z"
  />
)
const DatabaseGlyph = (p: GlyphProps) => (
  <Drawn
    {...p}
    d="M20 18C20 20.21 16.42 22 12 22C7.58 22 4 20.21 4 18V13.97C4.5 14.59 5.21 15.1 6.01 15.5C7.58 16.29 9.7 16.75 12 16.75C14.3 16.75 16.42 16.29 17.99 15.5C18.79 15.1 19.5 14.59 20 13.97V18ZM12 10.75C14.3 10.75 16.42 10.29 17.99 9.5C18.79 9.1 19.5 8.59 20 7.97V12C20 12.5 18.21 13.59 17.32 14.16C16 14.82 14.12 15.25 12 15.25C9.88 15.25 8 14.82 6.68 14.16C5.5 13.57 4 12.5 4 12V7.97C4.5 8.59 5.21 9.1 6.01 9.5C7.58 10.29 9.7 10.75 12 10.75ZM17.32 8.16C16 8.82 14.12 9.25 12 9.25C9.88 9.25 8 8.82 6.68 8.16C6.16 7.96 5.01 7.31 4.2 6.28C4.06 6.1 4.01 5.88 4.04 5.66C4.06 5.51 4.09 5.36 4.14 5.26C4.83 3.41 8.09 2 12 2C15.91 2 19.17 3.41 19.86 5.26C19.91 5.36 19.94 5.51 19.96 5.66C19.99 5.88 19.94 6.1 19.8 6.28C18.99 7.31 17.84 7.96 17.32 8.16Z"
  />
)
const AppGlyph = (p: GlyphProps) => (
  <Drawn
    {...p}
    d="M21.25 10.25C21.25 10.79 21.25 11.37 21.25 12C21.25 14.38 21.25 16.09 21.07 17.39C20.9 18.66 20.57 19.44 20 20C19.44 20.57 18.66 20.9 17.39 21.07C16.09 21.25 14.38 21.25 12 21.25C11.17 21.25 10.43 21.25 9.75 21.24V10.25H21.25ZM8.25 10.25V21.21C7.64 21.18 7.1 21.14 6.61 21.07C5.34 20.9 4.56 20.57 4 20C3.43 19.44 3.1 18.66 2.93 17.39C2.75 16.09 2.75 14.38 2.75 12C2.75 11.37 2.75 10.79 2.75 10.25H8.25ZM12 2.75C14.38 2.75 16.09 2.75 17.39 2.93C18.66 3.1 19.44 3.43 20 4C20.57 4.56 20.9 5.34 21.07 6.61C21.16 7.23 21.2 7.93 21.22 8.75H2.78C2.8 7.93 2.84 7.23 2.93 6.61C3.1 5.34 3.43 4.56 4 4C4.56 3.43 5.34 3.1 6.61 2.93C7.91 2.75 9.62 2.75 12 2.75ZM6 5C5.45 5 5 5.45 5 6C5 6.55 5.45 7 6 7C6.55 7 7 6.55 7 6C7 5.45 6.55 5 6 5ZM9 5C8.45 5 8 5.45 8 6C8 6.55 8.45 7 9 7C9.55 7 10 6.55 10 6C10 5.45 9.55 5 9 5ZM12 5C11.45 5 11 5.45 11 6C11 6.55 11.45 7 12 7C12.55 7 13 6.55 13 6C13 5.45 12.55 5 12 5Z"
  />
)
const BrowserGlyph = (p: GlyphProps) => (
  <Drawn
    {...p}
    d="M12 22C17.52 22 22 17.52 22 12C22 6.48 17.52 2 12 2C6.48 2 2 6.48 2 12C2 17.52 6.48 22 12 22ZM13.96 14.09C13.76 14.26 13.52 14.36 13.02 14.56C10.71 15.48 9.56 15.95 8.9 15.5C8.74 15.39 8.61 15.26 8.5 15.1C8.05 14.44 8.52 13.29 9.44 10.98C9.64 10.48 9.74 10.24 9.9 10.04C9.95 9.99 9.99 9.95 10.04 9.9C10.24 9.74 10.48 9.64 10.98 9.44C13.29 8.52 14.44 8.05 15.1 8.5C15.26 8.61 15.39 8.74 15.5 8.9C15.95 9.56 15.48 10.71 14.56 13.02C14.36 13.52 14.26 13.76 14.1 13.96C14.05 14.01 14.01 14.05 13.96 14.09Z"
  />
)
const TerminalGlyph = (p: GlyphProps) => (
  <Drawn
    {...p}
    d="M3.46 3.46C2 4.93 2 7.29 2 12C2 16.71 2 19.07 3.46 20.54C4.93 22 7.29 22 12 22C16.71 22 19.07 22 20.54 20.54C22 19.07 22 16.71 22 12C22 7.29 22 4.93 20.54 3.46C19.07 2 16.71 2 12 2C7.29 2 4.93 2 3.46 3.46ZM6.42 9.52C6.69 9.2 7.16 9.16 7.48 9.42L7.76 9.65C8.36 10.16 8.88 10.59 9.23 10.98C9.61 11.4 9.91 11.88 9.91 12.5C9.91 13.12 9.61 13.6 9.23 14.02C8.88 14.41 8.36 14.84 7.76 15.35L7.48 15.58C7.16 15.84 6.69 15.8 6.42 15.48C6.16 15.16 6.2 14.69 6.52 14.42L6.75 14.23C7.41 13.68 7.84 13.32 8.12 13.01C8.38 12.72 8.41 12.59 8.41 12.5C8.41 12.41 8.38 12.28 8.12 11.99C7.84 11.68 7.41 11.32 6.75 10.77L6.52 10.58C6.2 10.31 6.16 9.84 6.42 9.52ZM17.75 15C17.75 15.41 17.41 15.75 17 15.75H12C11.59 15.75 11.25 15.41 11.25 15C11.25 14.59 11.59 14.25 12 14.25H17C17.41 14.25 17.75 14.59 17.75 15Z"
  />
)
const NotesGlyph = (p: GlyphProps) => (
  <Drawn
    {...p}
    d="M8.75 2.01V22L15 22C17.83 22 19.24 22 20.12 21.12C21 20.24 21 18.83 21 16V8C21 5.17 21 3.76 20.12 2.88C19.24 2 17.83 2 15 2H9L8.75 2.01ZM10.75 6.5C10.75 6.09 11.09 5.75 11.5 5.75H16.5C16.91 5.75 17.25 6.09 17.25 6.5C17.25 6.91 16.91 7.25 16.5 7.25H11.5C11.09 7.25 10.75 6.91 10.75 6.5ZM10.75 10C10.75 9.59 11.09 9.25 11.5 9.25H16.5C16.91 9.25 17.25 9.59 17.25 10C17.25 10.41 16.91 10.75 16.5 10.75H11.5C11.09 10.75 10.75 10.41 10.75 10ZM3 7.25C3.01 4.91 3.08 3.68 3.88 2.88C4.55 2.2 5.54 2.05 7.25 2.01V21.99C5.54 21.95 4.55 21.8 3.88 21.12C3.08 20.32 3.01 19.09 3 16.75H4C4.41 16.75 4.75 16.41 4.75 16C4.75 15.59 4.41 15.25 4 15.25H3V12.75H4C4.41 12.75 4.75 12.41 4.75 12C4.75 11.59 4.41 11.25 4 11.25H3V8.75H4C4.41 8.75 4.75 8.41 4.75 8C4.75 7.59 4.41 7.25 4 7.25H3ZM3 7.25H2C1.59 7.25 1.25 7.59 1.25 8C1.25 8.41 1.59 8.75 2 8.75H3V8C3 7.74 3 7.49 3 7.25ZM3 12.75H2C1.59 12.75 1.25 12.41 1.25 12C1.25 11.59 1.59 11.25 2 11.25H3V12.75ZM3 15.25H2C1.59 15.25 1.25 15.59 1.25 16C1.25 16.41 1.59 16.75 2 16.75H3C3 16.51 3 16.26 3 16V15.25Z"
  />
)
const ProjectGlyph = (p: GlyphProps) => (
  <Drawn
    {...p}
    d="M12 2C16.71 2 19.07 2 20.54 3.46C22 4.93 22 7.29 22 12C22 16.71 22 19.07 20.54 20.54C19.07 22 16.71 22 12 22C7.29 22 4.93 22 3.46 20.54C2 19.07 2 16.71 2 12C2 7.29 2 4.93 3.46 3.46C4.93 2 7.29 2 12 2ZM17 5.25C16.59 5.25 16.25 5.59 16.25 6V18C16.25 18.41 16.59 18.75 17 18.75C17.41 18.75 17.75 18.41 17.75 18V6C17.75 5.59 17.41 5.25 17 5.25ZM7 5.25C6.59 5.25 6.25 5.59 6.25 6V15C6.25 15.41 6.59 15.75 7 15.75C7.41 15.75 7.75 15.41 7.75 15V6C7.75 5.59 7.41 5.25 7 5.25ZM12 5.25C11.59 5.25 11.25 5.59 11.25 6V11C11.25 11.41 11.59 11.75 12 11.75C12.41 11.75 12.75 11.41 12.75 11V6C12.75 5.59 12.41 5.25 12 5.25Z"
  />
)

const kindIcon: Record<string, Glyph> = {
  doc: DocGlyph,
  sheet: SheetGlyph,
  database: DatabaseGlyph,
  app: AppGlyph,
  browser: BrowserGlyph,
  terminal: TerminalGlyph,
}

export const iconOfKind = (kind: string): Glyph => (isNodeKind(kind) ? (kindIcon[kind] ?? FileQuestion) : FileQuestion)

/** One icon of the set by its name. The file with all of them is fetched the first time one is on screen. */
export function SolarIcon({ name, size = 16 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} aria-hidden="true" data-icon={name}>
      <use href={`${solar}#${name}`} />
    </svg>
  )
}

/** Before the set there were emoji, and a restore point can bring one back: those show the default. */
const named = (icon: string | null): icon is string => icon !== null && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(icon)

/** A node's icon: the one it was given, otherwise its kind's; both in the kind's color. */
export function NodeIcon({ kind, icon, size = 16 }: { kind: string; icon: string | null; size?: number }) {
  const Icon = iconOfKind(kind)
  return (
    <span className="node-glyph" data-kind={kind} aria-hidden="true">
      {named(icon) ? <SolarIcon name={icon} size={size} /> : <Icon size={size} strokeWidth={1.75} />}
    </span>
  )
}

export function ProjectIcon({ project, size = 16 }: { project: Pick<Project, 'icon' | 'flavor'>; size?: number }) {
  const Icon = project.flavor === 'notes' ? NotesGlyph : ProjectGlyph
  return (
    <span className="node-glyph" data-kind={project.flavor === 'notes' ? 'notes' : 'project'} aria-hidden="true">
      {named(project.icon) ? <SolarIcon name={project.icon} size={size} /> : <Icon size={size} strokeWidth={1.75} />}
    </span>
  )
}
