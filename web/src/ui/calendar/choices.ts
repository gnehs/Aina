/** What a calendar leaves out, and what the panel that says so offers (decision 68). */
import type { NodeId, ProjectId } from '../../domain'
import type { Source } from './items'

/** Something turned off. `nodeId` null: the whole project. */
export type Hidden = { readonly projectId: ProjectId; readonly nodeId: NodeId | null }
/** How something is to be, so that sending it twice changes nothing. */
export type Change = Hidden & { readonly shown: boolean }

/** Whether both are about the same project or database. */
export const isSame = (a: Hidden, b: Hidden) => a.projectId === b.projectId && a.nodeId === b.nodeId

export function withChange(hidden: readonly Hidden[], { shown, projectId, nodeId }: Change): readonly Hidden[] {
  const source = { projectId, nodeId }
  const rest = hidden.filter((h) => !isSame(h, source))
  return shown ? rest : [...rest, source]
}

export const isShown = (
  source: { readonly projectId: ProjectId; readonly nodeId: NodeId },
  hidden: readonly Hidden[],
) => !hidden.some((h) => h.projectId === source.projectId && (h.nodeId === null || h.nodeId === source.nodeId))

/** `on`: what the person chose for it, which it keeps while its project is off. */
export type DatabaseChoice = { readonly nodeId: NodeId; readonly title: string; readonly on: boolean }
export type ProjectChoice = {
  readonly projectId: ProjectId
  readonly on: boolean
  readonly databases: readonly DatabaseChoice[]
}

/** What there is to choose from: the projects and databases that have a source, in the order of `sources`. */
export function choicesOf(
  sources: readonly Pick<Source, 'projectId' | 'nodeId' | 'title'>[],
  hidden: readonly Hidden[],
): ProjectChoice[] {
  const off = (projectId: ProjectId, nodeId: NodeId | null) => hidden.some((h) => isSame(h, { projectId, nodeId }))
  return [...Map.groupBy(sources, (s) => s.projectId)].map(([projectId, theirs]) => ({
    projectId,
    on: !off(projectId, null),
    databases: [...new Map(theirs.map((s) => [s.nodeId, s.title]))].map(([nodeId, title]) => ({
      nodeId,
      title,
      on: !off(projectId, nodeId),
    })),
  }))
}

/** A project with one database is one line: ticked only when both are on. */
export const isProjectTicked = ({ on, databases }: ProjectChoice) =>
  on && (databases.length > 1 || databases.every((d) => d.on))

/** What ticking a project's line changes. Turning it off leaves what was chosen of its databases. */
export function projectChanges(choice: ProjectChoice, shown: boolean): Change[] {
  const { projectId, databases } = choice
  const own: Change = { projectId, nodeId: null, shown }
  const [only, more] = databases
  return shown && only && !more && !only.on ? [own, { projectId, nodeId: only.nodeId, shown }] : [own]
}

/** How many lines of the panel are unticked, those under an unticked project counted with it. */
export const countOff = (choices: readonly ProjectChoice[]) =>
  choices.reduce((n, c) => n + (c.on ? c.databases.filter((d) => !d.on).length : 1), 0)
