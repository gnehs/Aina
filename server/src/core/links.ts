/**
 * The addresses of the places where something waits for a person to press a button. They only lead there:
 * nothing in one gives access or does anything, and the page asks who is looking as it always does.
 * web/src/state/router.ts reads them.
 */
import type { NodeId, ProjectId } from './ids'

/** The page of a draft project, where its owner turns it on. */
export const draftLink = (site: string, projectId: ProjectId) => `${site}/p/${projectId}?draft`

/** The page of an app, on the request to put version `number` live. */
export const publishLink = (site: string, projectId: ProjectId, nodeId: NodeId, number: number) =>
  `${site}/p/${projectId}/n/${nodeId}?ask=${number}`
