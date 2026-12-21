import { expect, test } from 'bun:test'
import { BasisSchema, ProjectIdSchema, z } from '../core/schema'
import { defineAction } from './define'

const common = {
  name: 'probe.write',
  summary: 'probe',
  mcp: null,
  scope: 'project',
  effect: 'write',
  role: 'use',
  run: () => null,
} as const

test('a write action whose input has no basis does not compile', () => {
  const withBasis = defineAction({
    ...common,
    input: z.object({ projectId: ProjectIdSchema, basis: BasisSchema }),
    example: { projectId: 'prj_01JEXAMPLE0000000000000000', basis: 0 },
  })
  // @ts-expect-error: the committer checks every write against basis, so the schema must declare it
  const withoutBasis = defineAction({
    ...common,
    input: z.object({ projectId: ProjectIdSchema }),
    example: { projectId: 'prj_01JEXAMPLE0000000000000000' },
  })
  expect([withBasis.name, withoutBasis.name]).toEqual(['probe.write', 'probe.write'])
})
