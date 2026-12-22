import type { AddressId, UserId } from '../core/ids'
import type { OpenedAddress } from '../core/reach'
import type { Db } from './sqlite'

/** Who an opened address is for. */
export const addressUses = ['browser', 'terminal', 'automation'] as const
export type AddressUse = { readonly [U in (typeof addressUses)[number]]: boolean }
export type AddressRow = OpenedAddress &
  AddressUse & { readonly id: AddressId; readonly addedBy: UserId; readonly at: string }

type Row = {
  id: AddressId
  host: string
  ports: string
  browser: number
  terminal: number
  automation: number
  added_by: UserId
  at: string
}

const values = (use: AddressUse) => addressUses.map((u) => (use[u] ? 1 : 0))

/** The part of aina.db for the addresses inside the network that admins opened. */
export function createAddressTable(db: Db) {
  return {
    all(): AddressRow[] {
      return db.all<Row>('SELECT * FROM open_addresses ORDER BY host, ports').map((r) => ({
        id: r.id,
        host: r.host,
        ports: JSON.parse(r.ports) as number[],
        browser: r.browser === 1,
        terminal: r.terminal === 1,
        automation: r.automation === 1,
        addedBy: r.added_by,
        at: r.at,
      }))
    },
    /** false when the same address is there already. */
    add(a: AddressRow): boolean {
      return (
        db.run(
          'INSERT INTO open_addresses (id, host, ports, browser, terminal, automation, added_by, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
          [a.id, a.host, JSON.stringify(a.ports), ...values(a), a.addedBy, a.at],
        ).changes === 1
      )
    },
    setUse(id: AddressId, use: AddressUse): boolean {
      return (
        db.run('UPDATE open_addresses SET browser = ?, terminal = ?, automation = ? WHERE id = ?', [...values(use), id])
          .changes === 1
      )
    },
    remove: (id: AddressId): boolean => db.run('DELETE FROM open_addresses WHERE id = ?', [id]).changes === 1,
  }
}
