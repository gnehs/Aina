import { spyOn } from 'bun:test'
import type { Gate } from '../gate/gate'

/** Does `act` once the next write has been let in, before what it writes is worked out. */
export function inNextWrite(gate: Gate, act: () => void): void {
  const open = gate.open.bind(gate)
  const spy = spyOn(gate, 'open')
  spy.mockImplementation((session, id, need) => {
    const h = open(session, id, need)
    if (h.ok && need.mode === 'write') {
      spy.mockRestore()
      act()
    }
    return h
  })
}
