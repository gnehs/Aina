/**
 * Runs inside a project's own network, where there is only loopback. Carries what connects to the proxy's
 * port to the socket that is the project's one way out. The other side of that socket decides.
 */
import { connect, createServer } from 'node:net'

export function startBridge(socket: string, port: number) {
  createServer((from) => {
    const to = connect(socket)
    from.on('error', () => to.destroy())
    to.on('error', () => from.destroy())
    from.on('close', () => to.destroy())
    // What the other side sent may still be on its way to a slower reader.
    to.on('close', () => (to.readableEnded ? from.end() : from.destroy()))
    from.pipe(to).pipe(from)
  }).listen(port, '127.0.0.1', () => process.stdout.write('ready\n'))
}
