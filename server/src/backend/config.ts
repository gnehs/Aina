/** Settings of the backend program. How it was started decides some; the settings pages decide the rest. */
import { type Env, programSettings, type Told } from '../programs/config'
import type { Live } from './host'

export function reader(env: Env) {
  const settings = programSettings(env, 'terminal')
  return (told: Told): Live => {
    const { value } = settings.read(told)
    return {
      on: value('backend.on'),
      process: {
        memoryMb: value('backend.memory_mb'),
        cpuSeconds: value('backend.cpu_seconds'),
        threads: value('backend.threads'),
      },
      perProcess: value('backend.requests'),
      perApp: value('backend.per_app'),
      total: value('backend.total'),
      queueMs: value('backend.queue_seconds') * 1000,
      answerMs: value('backend.answer_seconds') * 1000,
      streamMs: value('backend.stream_minutes') * 60_000,
      afterMs: value('backend.after_seconds') * 1000,
      scheduledMs: value('backend.scheduled_minutes') * 60_000,
      timeZone: value('network.timezone'),
      keptEach: 64 * 1024 * 1024,
      idleMs: 2_000,
    }
  }
}
