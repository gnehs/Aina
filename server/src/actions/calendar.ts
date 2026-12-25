/**
 * What a person turned off on their calendars (docs/decisions/68). It changes only what they see, so no
 * role asks for it: whoever can look at a project may say what of it they do not want to see. A project or
 * a database they cannot see is answered like one that does not exist.
 */
import { assertSession, type Session } from '../core/actor'
import { fail } from '../core/errors'
import type { UserId } from '../core/ids'
import type { Gate } from '../gate/gate'
import type { AinaDb } from '../store/aina-db'
import type { HiddenSource } from '../store/calendar-hidden'

export function createCalendarChoices(aina: AinaDb, gate: Gate) {
  const userOf = (session: Session): UserId => {
    assertSession(session)
    return session.actor.kind === 'human' ? session.actor.userId : fail.notFound()
  }

  return {
    /**
     * Everything turned off on the calendar of all projects, or on the projects' own. It may name what
     * the person can no longer see: whoever answers with it leaves that out.
     */
    hidden: (session: Session, overall: boolean): HiddenSource[] => aina.calendarHidden.of(userOf(session), overall),
    set(session: Session, overall: boolean, source: HiddenSource, shown: boolean): void {
      const user = userOf(session)
      const handle = gate.readable(session).find((h) => h.project.id === source.projectId) ?? fail.notFound()
      if (source.nodeId !== null) {
        const node = handle
          .view()
          .nodes()
          .find((n) => n.id === source.nodeId)
        if (node?.kind !== 'database') fail.notFound()
      }
      aina.calendarHidden.set(user, overall, source, !shown)
    },
  }
}
