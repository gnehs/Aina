import type { ProjectId, UserId } from '../core/ids'
import type { ProjectRows } from './belongings'
import type { Db } from './sqlite'

/** What goes with a project (belongings.ts): its own feeds, and what any feed takes of its tables. */
export const calendarFeedRows: readonly ProjectRows[] = [
  { table: 'calendar_feed_columns', where: 'project_id = ?' },
  { table: 'calendar_feeds', where: 'project_id = ?' },
]

/** One person's subscription to one calendar (docs/decisions/88). */
export type CalendarFeed = {
  readonly id: string
  readonly user: UserId
  /** null: the calendar of all projects. */
  readonly project: ProjectId | null
  /** As it stands in the address: whoever holds it reads the feed. */
  readonly secret: string
  readonly language: string
  readonly madeAt: string
}

/** A column whose words go in the events of its table. */
export type FeedColumn = { readonly projectId: ProjectId; readonly tableId: string; readonly columnId: string }

type Row = {
  id: string
  user_id: UserId
  project_id: ProjectId | null
  secret: string
  language: string
  made_at: string
}

const toFeed = (r: Row | undefined | null): CalendarFeed | null =>
  r
    ? {
        id: r.id,
        user: r.user_id,
        project: r.project_id,
        secret: r.secret,
        language: r.language,
        madeAt: r.made_at,
      }
    : null

/** The part of aina.db for calendar subscriptions. One that is turned off is gone. */
export function createCalendarFeedTable(db: Db) {
  return {
    of: (user: UserId, project: ProjectId | null): CalendarFeed | null =>
      toFeed(
        db.get<Row>("SELECT * FROM calendar_feeds WHERE user_id = ? AND ifnull(project_id, '') = ?", [
          user,
          project ?? '',
        ]),
      ),
    bySecret: (secret: string): CalendarFeed | null =>
      toFeed(db.get<Row>('SELECT * FROM calendar_feeds WHERE secret = ?', [secret])),
    add(f: CalendarFeed): void {
      db.run(
        'INSERT INTO calendar_feeds (id, user_id, project_id, secret, language, made_at) VALUES (?, ?, ?, ?, ?, ?)',
        [f.id, f.user, f.project, f.secret, f.language, f.madeAt],
      )
    },
    changeSecret(id: string, secret: string): void {
      db.run('UPDATE calendar_feeds SET secret = ? WHERE id = ?', [secret, id])
    },
    /** What it takes along goes too (ON DELETE CASCADE). */
    remove(id: string): void {
      db.run('DELETE FROM calendar_feeds WHERE id = ?', [id])
    },
    columns: (id: string): FeedColumn[] =>
      db
        .all<{ project_id: ProjectId; table_id: string; column_id: string }>(
          'SELECT project_id, table_id, column_id FROM calendar_feed_columns WHERE feed_id = ?',
          [id],
        )
        .map((r) => ({ projectId: r.project_id, tableId: r.table_id, columnId: r.column_id })),
    /** Says how it is to be, so saying it again changes nothing. */
    setColumn(id: string, { projectId, tableId, columnId }: FeedColumn, included: boolean): void {
      db.run(
        included
          ? 'INSERT OR IGNORE INTO calendar_feed_columns (feed_id, project_id, table_id, column_id) VALUES (?, ?, ?, ?)'
          : 'DELETE FROM calendar_feed_columns WHERE feed_id = ? AND project_id = ? AND table_id = ? AND column_id = ?',
        [id, projectId, tableId, columnId],
      )
    },
  }
}
