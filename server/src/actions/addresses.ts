/**
 * Addresses inside the network that admins open to agents. Nothing is open until one does. The programs
 * that make the connections hold a copy, told again on every change; what may never be opened is theirs
 * to refuse, because only they see where a name leads (programs/reach.ts).
 */
import type { Session } from '../core/actor'
import { fail } from '../core/errors'
import { type AddressId, newId } from '../core/ids'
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
      adminOf(session)
      if (!aina.addresses.remove(id)) fail.notFound()
      onChange()
      return list(session)
    },
  }
}
export type Addresses = ReturnType<typeof createAddresses>
