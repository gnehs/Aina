/** A trial that finds nothing wrong, whatever is (isolate/confine.test.ts). */
import { next, say } from '../isolate/channel'

say({ type: 'ready' })
await next()
say({ type: 'done', rssMb: 1 }, Buffer.from('[]'))
await next()
