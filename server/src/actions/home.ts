/**
 * What the home page shows of a person's pages (docs/decisions/90): the ones they pinned, and the names of
 * the ones their browser says they opened last. Only a page they can see now is named. One they cannot is
 * left out like one that never was, and a pin on it is kept for when they can again. Its project is still said
 * to be worth watching, without a word of the page, so that it comes back to a home page left open.
 */
import { assertSession, type Session } from '../core/actor'
import { fail } from '../core/errors'
import type { NodeId, ProjectId, Rev, UserId } from '../core/ids'
import { writable } from '../core/lifecycle'
import { text } from '../core/text'
import type { Gate, Handle } from '../gate/gate'
import type { ReadView } from '../gate/view'
import type { AinaDb } from '../store/aina-db'
import type { Pin } from '../store/pins'

export const pinLimit = 50

/** What a card or a line of the home page is drawn from. */
export type HomePage = Pin & {
  readonly kind: string
  readonly title: string
  readonly icon: string | null
  /** The project's clock: a picture of the page is read again when it moved on. */
  readonly basis: Rev
}

export function createHome(
  aina: AinaDb,
  gate: Gate,
  /** Null where a project's files cannot be opened: that keeps no one from their other pages. */
  clockOf: (h: Handle<'read', 'view'>) => Rev | null,
) {
  const userOf = (session: Session): UserId => {
    assertSession(session)
    return session.actor.kind === 'human' ? session.actor.userId : fail.notFound()
  }

  /** The page as this session has it now, or null. Each project is opened once however many are asked about. */
  function seer(session: Session) {
    const handles = new Map(
      gate
        .readable(session)
        .filter((h) => writable(h.project.lifecycle))
        .map((h) => [h.project.id, h]),
    )
    const opened = new Map<ProjectId, { view: ReadView; basis: Rev } | null>()
    const see = ({ projectId, nodeId }: Pin): HomePage | null => {
      let at = opened.get(projectId)
      if (at === undefined) {
        const h = handles.get(projectId)
        const basis = h ? clockOf(h) : null
        at = h && basis !== null ? { view: h.view(), basis } : null
        opened.set(projectId, at)
      }
      const node = at?.view.findNode(nodeId)
      if (!at || !node) return null
      return { projectId, nodeId, kind: node.kind, title: node.title, icon: node.icon, basis: at.basis }
    }
    /** The projects of everything asked about so far, each as far as it had come. */
    const looked = () => [...opened].flatMap(([projectId, at]) => (at ? [{ projectId, basis: at.basis }] : []))
    return Object.assign(see, { looked })
  }

  const same = (pin: Pin, nodeId: NodeId) => pin.nodeId === nodeId

  /** The person's pins and how to see a page, for a write about one they must be able to see. */
  function about(session: Session, page: Pin) {
    const user = userOf(session)
    const see = seer(session)
    if (!see(page)) fail.notFound()
    return { user, see, pins: aina.pins.of(user) }
  }

  return {
    /** `watch`: where a change can alter the answer, by the project's clock as `projects.versions` says it. */
    read(
      session: Session,
      recent: readonly Pin[],
    ): { pins: HomePage[]; recent: HomePage[]; watch: { projectId: ProjectId; basis: Rev }[] } {
      const user = userOf(session)
      const see = seer(session)
      const seen = (pages: readonly Pin[]) => pages.flatMap((p) => see(p) ?? [])
      const named = { pins: seen(aina.pins.of(user)), recent: seen(recent) }
      return { ...named, watch: see.looked() }
    },

    /** At the end. One that is pinned already stays where it is. */
    pin(session: Session, page: Pin): void {
      const { user, see, pins } = about(session, page)
      if (pins.some((p) => same(p, page.nodeId))) return
      // Those out of sight do not count: the person could not make room by taking them off.
      if (pins.filter((p) => see(p)).length >= pinLimit) fail.notAllowed(text.rules.pinLimit(pinLimit))
      aina.transaction(() => aina.pins.write(user, [...pins, page]))
    },

    unpin(session: Session, page: Pin): void {
      const { user, pins } = about(session, page)
      aina.transaction(() =>
        aina.pins.write(
          user,
          pins.filter((p) => !same(p, page.nodeId)),
        ),
      )
    },

    /** Right after `afterId`, first of all for null. Both must be pins of theirs that they can see. */
    move(session: Session, page: Pin, afterId: NodeId | null): void {
      const { user, see, pins } = about(session, page)
      const moving = pins.find((p) => same(p, page.nodeId)) ?? fail.notFound()
      const after = pins.find((p) => p.nodeId === afterId)
      if (afterId !== null && !(after && see(after))) fail.notFound()
      if (afterId === moving.nodeId) return
      const rest = pins.filter((p) => p !== moving)
      rest.splice(after ? rest.indexOf(after) + 1 : 0, 0, moving)
      aina.transaction(() => aina.pins.write(user, rest))
    },
  }
}

export type Home = ReturnType<typeof createHome>
