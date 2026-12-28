/**
 * The page of notifications (docs/decisions/76): one place that asks every project a person can see what waits
 * for them, what went wrong and what changed. Nothing of it is kept but what they said they have seen. Each
 * thing is found the way its own screen finds it, with the same role, so it says no more than that screen.
 */

import type { Apps } from '../apps/service'
import { type ChangeSummary, changesOf } from '../changes/history'
import { atLeast } from '../core/access'
import { actorKey, assertSession, type Session } from '../core/actor'
import { appReachChanges, projectFaceChanges } from '../core/change'
import { needsOfConnections } from '../core/connections'
import { fail } from '../core/errors'
import type { ProjectId, UserId } from '../core/ids'
import { writable } from '../core/lifecycle'
import { type ErrorNotice, noticeRules, type WaitingNotice } from '../core/notices'
import type { TableResolver } from '../core/table'
import { text } from '../core/text'
import type { Gate, Handle } from '../gate/gate'
import type { AinaDb } from '../store/aina-db'
import type { createAppConnections } from './app-connections'
import type { createAutomation } from './automation'
import type { createBrowser } from './browser'
import type { FaceBook } from './faces'

export type NoticeChange = ChangeSummary & { readonly projectId: ProjectId }
/** A place in the list of changes of all projects. */
export type ChangesBefore = { readonly at: string; readonly id: string }

export type NoticeSources = {
  readonly aina: AinaDb
  readonly gate: Gate
  readonly tables: TableResolver
  readonly faces: FaceBook
  readonly apps: Apps['project']
  readonly connections: ReturnType<typeof createAppConnections>
  readonly browser: ReturnType<typeof createBrowser>['account']
  readonly automation: ReturnType<typeof createAutomation>['project']
  /** False where a project's files cannot be opened: that keeps no one from hearing of the others. */
  readonly opens: (h: Handle<'read', 'view'>) => boolean
}

const changesPage = 50

export function createNotices(from: NoticeSources) {
  const { aina, gate } = from

  const userOf = (session: Session): UserId => {
    assertSession(session)
    return session.actor.kind === 'human' ? session.actor.userId : fail.notFound()
  }
  /** An archived project asks nothing of anybody and tells of nothing. */
  const projectsOf = (session: Session) => gate.readable(session).filter((h) => writable(h.project.lifecycle))
  const may = (h: Handle, what: keyof typeof noticeRules) => atLeast(h.role, noticeRules[what].role)

  /** Everything found in one project, then only what the rules give to the role this person has there. */
  function ofProject(h: Handle, user: UserId): { waiting: WaitingNotice[]; errors: ErrorNotice[] } {
    const projectId = h.project.id
    const waiting: WaitingNotice[] = []
    const errors: ErrorNotice[] = []
    for (const { nodeId, title, icon, ...app } of from.apps.attention(h)) {
      const node = { projectId, nodeId, title, icon }
      if (app.requested) waiting.push({ what: 'publish_asked', ...node })
      if (app.connects && may(h, 'connection')) {
        const { connections } = from.connections.list(h, nodeId)
        for (const need of needsOfConnections(connections, h.role === 'owner')) {
          waiting.push({ what: 'connection', ...node, connection: need.connection.name })
        }
      }
      if (app.buildFailed) {
        const { needsLook, ...went } = app.buildFailed
        const said = needsLook ? text.apps.needsLook(needsLook.live) : went.said
        errors.push({ what: 'build_failed', item: `build:${nodeId}`, ...node, ...went, said })
      }
      for (const { hash, ...went } of app.errors) {
        errors.push({ what: 'app_error', item: `error:${nodeId}:${hash}`, ...node, ...went })
      }
      for (const went of app.failures) {
        errors.push({ what: 'backend_failed', item: `backend:${nodeId}:${went.failure}`, ...node, ...went })
      }
    }
    if (may(h, 'automation_failed')) {
      const { sites, stopped, failures } = from.automation.attention(h)
      for (const site of sites) waiting.push({ what: 'site_asked', projectId, ...site })
      if (stopped.length) waiting.push({ what: 'automation_stopped', projectId, triggers: stopped })
      for (const failed of failures) {
        errors.push({ what: 'automation_failed', projectId, item: `automation:${failed.triggerId}`, ...failed })
      }
    }
    // Only whoever it is for sees a draft, but a member of one is not asked to keep it.
    if (h.project.owner === user && h.project.lifecycle === 'draft' && h.project.createdByAgent) {
      waiting.push({ what: 'draft', projectId })
    }
    return { waiting: waiting.filter((n) => may(h, n.what)), errors: errors.filter((n) => may(h, n.what)) }
  }

  return {
    async current(session: Session): Promise<{ waiting: WaitingNotice[]; errors: ErrorNotice[] }> {
      const user = userOf(session)
      // Asked first: what a person may see is decided after it, not before a wait.
      const browsers = await from.browser.overview(session)
      const open = projectsOf(session).filter(from.opens)
      const found = open.map((h) => ofProject(h, user))
      const shown = new Set(open.map((h) => h.project.id))
      const asked: WaitingNotice[] = browsers.projects.flatMap(({ projectId, nodeId, needs }) =>
        shown.has(projectId) ? needs.map((need) => ({ what: 'browser' as const, projectId, nodeId, ...need })) : [],
      )
      const dismissed = new Map(aina.notices.dismissed(user).map((d) => [`${d.projectId} ${d.item}`, d.at]))
      return {
        waiting: [...asked, ...found.flatMap((f) => f.waiting)],
        errors: found
          .flatMap((f) => f.errors)
          .filter((e) => (dismissed.get(`${e.projectId} ${e.item}`) ?? '') < e.lastAt)
          .sort((a, b) => b.lastAt.localeCompare(a.lastAt)),
      }
    },

    /**
     * The newest changes of every project whose history this person may read, older than `before`. `all`: with
     * those they made by their own hand, which are left out otherwise. What their agents did stays.
     */
    changes(session: Session, { all, before }: { all: boolean; before?: ChangesBefore | undefined }) {
      const user = userOf(session)
      const seen = from.faces.of(session)
      const filter = {
        kind: 'content' as const,
        also: [...appReachChanges, ...projectFaceChanges],
        before,
        page: changesPage / 2,
        ...(!all && { notBy: actorKey({ kind: 'human', userId: user }) }),
      }
      const lists = projectsOf(session)
        .filter((h) => atLeast(h.role, 'use') && from.opens(h))
        .map((h) => {
          const rest = changesOf(h, from.tables, filter)
          return { projectId: h.project.id, rest, next: rest.next() }
        })
      const changes: NoticeChange[] = []
      for (;;) {
        let newest: { list: (typeof lists)[number]; change: ChangeSummary } | null = null
        for (const list of lists) {
          if (list.next.done) continue
          const change = list.next.value
          const later =
            newest && (change.at.localeCompare(newest.change.at) || change.id.localeCompare(newest.change.id))
          if (later === null || later > 0) newest = { list, change }
        }
        if (!newest || changes.length === changesPage) {
          return { changes, more: newest !== null, seenAt: aina.notices.seenAt(user) }
        }
        const { list, change } = newest
        changes.push({ ...change, actor: seen.actor(change.actor), projectId: list.projectId })
        list.next = list.rest.next()
      }
    },

    /**
     * "知道了": not listed again until it happens after `at`. Only in projects whose errors this person sees;
     * any other is answered like one that does not exist.
     */
    dismiss(session: Session, items: readonly { projectId: ProjectId; item: string; at: string }[]): void {
      const user = userOf(session)
      const open = new Map(projectsOf(session).map((h) => [h.project.id, h]))
      for (const { projectId } of items) {
        const h = open.get(projectId)
        if (!h || !atLeast(h.role, 'develop')) fail.notFound()
      }
      aina.transaction(() => {
        for (const item of items) aina.notices.dismiss(user, item)
      })
    },

    /** How far this person has read the list of changes. */
    see(session: Session, at: string): void {
      aina.notices.see(userOf(session), at)
    },
  }
}
