import { expect, test } from 'bun:test'
import { nothingTold } from '../programs/config'
import { hostConfig } from './config'

const limitsFrom = (env: Record<string, string>) =>
  hostConfig(env, { workspaces: '', socket: '', self: [] }).read(nothingTold).limits

const usual = {
  ...{ commands: 4, processes: 200, memoryMb: 2048, diskMb: 10_240 },
  ...{ idleMinutes: 30, defaultMinutes: 10, maxMinutes: 60 },
}

test('the limits the README names, each with its own variable', () => {
  expect(limitsFrom({})).toEqual(usual)
  expect(
    limitsFrom({
      ...{ AINA_TERMINAL_COMMANDS: '2', AINA_TERMINAL_PROCESSES: '50', AINA_TERMINAL_MEMORY_MB: '512' },
      ...{ AINA_TERMINAL_DISK_MB: '1000', AINA_TERMINAL_IDLE_MINUTES: '5' },
      ...{ AINA_TERMINAL_MINUTES: '3', AINA_TERMINAL_MAX_MINUTES: '20' },
    }),
  ).toEqual({
    ...{ commands: 2, processes: 50, memoryMb: 512, diskMb: 1000 },
    ...{ idleMinutes: 5, defaultMinutes: 3, maxMinutes: 20 },
  })
})

test('nonsense is not a limit of none, and no command starts with more than the most', () => {
  for (const bad of ['', '0', '-1', 'none', 'Infinity']) {
    expect(limitsFrom({ AINA_TERMINAL_DISK_MB: bad, AINA_TERMINAL_PROCESSES: bad })).toEqual(usual)
  }
  expect(limitsFrom({ AINA_TERMINAL_MAX_MINUTES: '5' })).toMatchObject({ defaultMinutes: 5, maxMinutes: 5 })
})
