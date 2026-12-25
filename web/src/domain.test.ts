import { expect, test } from 'bun:test'
import { agentCeiling, agentLimit, type Project, underCeiling, usableBy, widerThan } from './domain'

const project = (id: string, more: Partial<Project> = {}) =>
  ({ id, name: id, icon: null, role: 'owner', lifecycle: 'active', draft: null, ...more }) as Project
const all = (access: 'write' | 'read' | 'private') => ({ agentAccess: { mine: access, owner: access } })

test('an agent can use what was chosen for it, less what is kept from all of them', () => {
  const projects = [
    project('open'),
    project('read', all('read')),
    project('private', all('private')),
    project('closed', { role: 'develop', memberAgents: false }),
    project('unset'),
  ]
  const chosen = projects.slice(0, 4).map((p) => ({ projectId: p.id, access: 'write' as const }))
  const usable = (projectScope: 'all' | 'listed') =>
    projects.filter((p) => usableBy({ projectScope, projects: chosen }, p)).map((p) => p.id as string)
  expect(projects.map(agentLimit)).toEqual([null, 'read', 'private', 'closed', null])
  expect(usable('listed')).toEqual(['open', 'read'])
  expect(usable('all')).toEqual(['open', 'read', 'unset'])
  const off = {
    projectScope: 'all' as const,
    projects: [{ projectId: project('open').id, access: 'private' as const }],
  }
  expect(usableBy(off, project('open'))).toBe(false)
})

test('what one agent really gets is what was chosen, no more than what holds for all of them', () => {
  const ceilings = [
    project('open'),
    project('read', all('read')),
    project('private', all('private')),
    project('closed', { role: 'develop', memberAgents: false }),
    project('owner read', { role: 'develop', memberAgents: true, agentAccess: { mine: 'write', owner: 'read' } }),
  ].map(agentCeiling)
  expect(ceilings).toEqual(['write', 'read', 'private', 'private', 'read'])
  const got = (ceiling: 'write' | 'read' | 'private') =>
    (['write', 'read', 'private'] as const).map((chosen) => underCeiling(chosen, ceiling))
  expect(got('write')).toEqual(['write', 'read', 'private'])
  expect(got('read')).toEqual(['read', 'read', 'private'])
  expect(got('private')).toEqual(['private', 'private', 'private'])
  expect((['write', 'read', 'private'] as const).map((a) => widerThan(a, 'read'))).toEqual([true, false, false])
})
