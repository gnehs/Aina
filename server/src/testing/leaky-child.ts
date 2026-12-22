/** A child that says it is locked in and is not (isolate/confine.test.ts). */
import { attempts } from '../isolate/attempts'
import { next, say } from '../isolate/channel'

say({ type: 'ready' })
const { body } = await next()
say({ type: 'done', rssMb: 1 }, Buffer.from(JSON.stringify(attempts(JSON.parse(body.toString('utf8'))))))
await next()
