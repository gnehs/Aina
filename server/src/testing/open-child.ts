/** A child on a machine whose kernel has nothing to lock it in with (isolate/confine.test.ts). */
import { say } from '../isolate/channel'

say({ type: 'open', why: 'no_seccomp', detail: '' })
