import type { AddressId, UserId } from '../core/ids'
import type { OpenedAddress } from '../core/reach'
import type { Db } from './sqlite'

/** Who an opened address is for. */
export type AddressUse = { readonly browser: boolean; readonly terminal: boolean }
export type AddressRow = OpenedAddress &
  AddressUse & { readonly id: AddressId; readonly addedBy: UserId; readonly at: string }

type Row = {
  id: AddressId
  host: string
  ports: string
  browser: number
  terminal: number
  added_by: UserId
  at: string
}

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
        addedBy: r.added_by,
        at: r.at,
      }))
    },
    /** false when the same address is there already. */
    add(a: AddressRow): boolean {
      return (
        db.run(
          'INSERT INTO open_addresses (id, host, ports, browser, terminal, added_by, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
          [a.id, a.host, JSON.stringify(a.ports), a.browser ? 1 : 0, a.terminal ? 1 : 0, a.addedBy, a.at],
        ).changes === 1
      )
    },
    setUse(id: AddressId, use: AddressUse): boolean {
      const values = [use.browser ? 1 : 0, use.terminal ? 1 : 0, id]
      return db.run('UPDATE open_addresses SET browser = ?, terminal = ? WHERE id = ?', values).changes === 1
    },
    remove: (id: AddressId): boolean => db.run('DELETE FROM open_addresses WHERE id = ?', [id]).changes === 1,
  }
}
