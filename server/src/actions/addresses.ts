/**
 * Addresses inside the network that admins open to agents. Nothing is open until one does. The programs
 * that make the connections hold a copy, told again on every change; what may never be opened is theirs
 * to refuse, because only they see where a name leads (programs/reach.ts).
 */
import type { Session } from '../core/actor'
import { fail } from '../core/errors'
import { type AddressId, newId, type UserId } from '../core/ids'
import { readOpenHost } from '../core/reach'
import { text } from '../core/text'
import { activeAdmin } from '../store/account-state'
import type { AddressUse } from '../store/addresses'
import type { AinaDb } from '../store/aina-db'

const maxAddresses = 200

export function createAddresses(aina: AinaDb, onChange: () => void) {
  const adminOf = ({ actor }: Session) =>
    actor.kind === 'human' && activeAdmin(aina, actor.userId) ? actor : fail.notFound()

  const list = (session: Session) => {
    adminOf(session)
    return {
      addresses: aina.addresses.all().map((a) => ({ ...a, addedBy: aina.user(a.addedBy)?.name ?? '' })),
    }
  }
  /** Into the record of what admins change, by name. */
  const noted = (by: UserId, change: 'set' | 'reset', a: { host: string; ports: readonly number[] }) => {
    const said = a.ports.length ? `${a.host}:${a.ports.join(',')}` : a.host
    const values = change === 'set' ? { before: null, after: said } : { before: said, after: null }
    const note = { key: 'network.open_address', change, ...values, at: new Date().toISOString() }
    aina.settings.note(note, { userId: by, name: aina.user(by)?.name ?? by })
  }
  return {
    list,
    open(session: Session, input: { host: string; ports: readonly number[] } & AddressUse) {
      const { userId } = adminOf(session)
      const read = readOpenHost(input.host)
      if ('problem' in read) return fail.invalid([{ path: 'host', message: text.addresses.problems[read.problem] }])
      if (aina.addresses.all().length >= maxAddresses) fail.notAllowed(text.addresses.tooMany(maxAddresses))
      const added = aina.addresses.add({
        id: newId.address(),
        host: read.host,
        ports: [...new Set(input.ports)].sort((a, b) => a - b),
        browser: input.browser,
        terminal: input.terminal,
        automation: input.automation,
        addedBy: userId,
        at: new Date().toISOString(),
      })
      if (!added) fail.notAllowed(text.addresses.already)
      noted(userId, 'set', { host: read.host, ports: input.ports })
      onChange()
      return list(session)
    },
    setUse(session: Session, id: AddressId, use: AddressUse) {
      adminOf(session)
      if (!aina.addresses.setUse(id, use)) fail.notFound()
      onChange()
      return list(session)
    },
    close(session: Session, id: AddressId) {
      const { userId } = adminOf(session)
      const closed = aina.addresses.all().find((a) => a.id === id)
      if (!closed || !aina.addresses.remove(id)) return fail.notFound()
      noted(userId, 'reset', closed)
      onChange()
      return list(session)
    },
  }
}
export type Addresses = ReturnType<typeof createAddresses>
