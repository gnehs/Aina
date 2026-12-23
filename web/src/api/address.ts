import type { ProjectId } from '../domain'

/**
 * A page opened from a view link has its own addresses. The link's cookie goes to those alone, and they
 * take no notice of a login, so someone logged in sees what any visitor would.
 */
let link: string | null = null
export const readThroughLink = (linkId: string) => {
  link = linkId
}

export const actionUrl = (action: string) =>
  link === null ? `/api/actions/${action}` : `/api/shared/${link}/actions/${action}`

/** One version's bytes; `?download` saves instead of showing. It answers only to someone who may see the file. */
export const contentUrl = (projectId: ProjectId, fileId: string, version: number | string) =>
  link === null
    ? `/api/files/content/${encodeURIComponent(projectId)}/${fileId}/${version}`
    : `/api/shared/${link}/files/${fileId}/${version}`
