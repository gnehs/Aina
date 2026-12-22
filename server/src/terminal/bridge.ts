/** Runs inside a project's own network, where there is only loopback. The other side of each socket decides. */
import { connect, createServer, type Socket } from 'node:net'

/** What one says the other hears, until either is gone. */
export function join(from: Socket, to: Socket) {
  from.on('error', () => to.destroy())
  to.on('error', () => from.destroy())
  from.on('close', () => to.destroy())
  // What the other side sent may still be on its way to a slower reader.
  to.on('close', () => (to.readableEnded ? from.end() : from.destroy()))
  from.pipe(to).pipe(from)
}

/** Carries what connects to the proxy's port to the socket that is the project's one way out. */
export function startBridge(socket: string, port: number) {
  createServer((from) => join(from, connect(socket))).listen(port, '127.0.0.1', () => process.stdout.write('ready\n'))
}

const spares = 6
/**
 * The way in, to the server an app is developed with: connections that wait at `socket` until the program
 * outside uses one. It cannot say where to, only that it wants the project's port.
 */
export function startWayIn(socket: string, port: number) {
  const wait = () => {
    const from = connect(socket)
    from.on('error', () => from.destroy())
    const again = () => setTimeout(wait, 1000)
    from.once('close', again)
    from.once('data', (first) => {
      from.pause()
      from.off('close', again)
      wait()
      const to = connect(port, '127.0.0.1')
      to.write(first)
      join(from, to)
    })
  }
  for (let i = 0; i < spares; i++) wait()
}
