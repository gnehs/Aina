/**
 * Calendar subscriptions (docs/decisions/88): an address at which a calendar app reads what its person sees
 * on one calendar, without logging in. Like what they turned off there, it is their own, so no role is
 * asked for; but only they make, see or close it, in person.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { assertSession, type Session } from '../core/actor'
import { fail } from '../core/errors'
import type { ProjectId, UserId } from '../core/ids'
import { isLanguage, type Language } from '../core/languages'
import { currentLanguage } from '../core/speaking'
import type { FeedReader } from '../core/visitor'
import type { Gate } from '../gate/gate'
import type { AinaDb } from '../store/aina-db'
import type { CalendarFeed, FeedColumn } from '../store/calendar-feeds'

const newSecret = () => randomBytes(32).toString('base64url')

export function createCalendarFeeds(aina: AinaDb, gate: Gate) {
  /** The caller, once the calendar they name is one they can see. `project` null: that of all projects. */
  const userOf = (session: Session, project: ProjectId | null): UserId => {
    assertSession(session)
    if (session.actor.kind !== 'human' || session.app) return fail.notFound()
    if (project !== null && !gate.readable(session).some((h) => h.project.id === project)) fail.notFound()
    return session.actor.userId
  }
  const feedOf = (session: Session, project: ProjectId | null) =>
    aina.calendarFeeds.of(userOf(session, project), project)
  const there = (session: Session, project: ProjectId | null): CalendarFeed =>
    feedOf(session, project) ?? fail.notFound()

  return {
    of: (session: Session, project: ProjectId | null) => {
      const feed = feedOf(session, project)
      return feed && { ...feed, columns: aina.calendarFeeds.columns(feed.id) }
    },
    /** One for each calendar: asking again leaves the one there is. */
    open(session: Session, project: ProjectId | null): void {
      const user = userOf(session, project)
      if (aina.calendarFeeds.of(user, project)) return
      aina.calendarFeeds.add({
        id: randomUUID(),
        user,
        project,
        secret: newSecret(),
        language: currentLanguage(),
        madeAt: new Date().toISOString(),
      })
    },
    /** A new address for the same subscription: the old one stops at once. */
    replace(session: Session, project: ProjectId | null): void {
      aina.calendarFeeds.changeSecret(there(session, project).id, newSecret())
    },
    close(session: Session, project: ProjectId | null): void {
      const feed = feedOf(session, project)
      if (feed) aina.calendarFeeds.remove(feed.id)
    },
    setColumn(session: Session, project: ProjectId | null, column: FeedColumn, included: boolean): void {
      aina.calendarFeeds.setColumn(there(session, project).id, column, included)
    },
    /**
     * For who came with the secret: everything the feed is made from, as it is now. null: it opens nothing.
     */
    read(reader: FeedReader) {
      const projects = gate.feed(reader)
      const person = aina.user(reader.user)
      const feed = aina.calendarFeeds.of(reader.user, reader.project)
      if (!projects || !person || feed?.id !== reader.feedId) return null
      const chosen = person.language ?? feed.language
      return {
        projects,
        overall: reader.project === null,
        hidden: aina.calendarHidden.of(reader.user, reader.project === null),
        columns: aina.calendarFeeds.columns(feed.id),
        zone: person.timezone,
        language: isLanguage(chosen) ? chosen : (undefined as Language | undefined),
        madeAt: feed.madeAt,
      }
    },
  }
}
