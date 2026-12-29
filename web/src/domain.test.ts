import { expect, test } from 'bun:test'
import {
  agentCeiling,
  agentLimit,
  inSidebarOrder,
  listedCeiling,
  type Project,
  type Section,
  type Tool,
  toolsFor,
  underCeiling,
  usableBy,
  widerThan,
} from './domain'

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

test('a viewer’s agents only read, and a reason that keeps them further out is the one given', () => {
  const viewing = (more: Partial<Project> = {}) => project('p', { role: 'view', memberAgents: true, ...more })
  const cases = [
    viewing(),
    viewing(all('read')),
    viewing(all('private')),
    viewing({ memberAgents: false }),
    project('user', { role: 'use', memberAgents: true }),
  ]
  expect(cases.map(agentLimit)).toEqual(['viewer', 'read', 'private', 'closed', null])
  expect(cases.map(agentCeiling)).toEqual(['read', 'read', 'private', 'private', 'write'])
  expect(usableBy({ projectScope: 'all', projects: [] }, viewing())).toBe(true)
})

test('where the members are listed too, the older of the two never widens what may be had', () => {
  const mine = project('p', { role: 'develop', memberAgents: true })
  expect(listedCeiling(mine, 'write', 'develop')).toBe('write')
  expect(listedCeiling(mine, 'write', 'view')).toBe('read')
  expect(listedCeiling({ ...mine, role: 'view' }, 'write', 'develop')).toBe('read')
  expect(listedCeiling(mine, null, 'develop')).toBe('private')
  expect(listedCeiling({ ...mine, ...all('read') }, 'write', 'develop')).toBe('read')
})

test('projects in the order of the sidebar: drafts, their own sections, the rest, archived last', () => {
  const work = { id: 'work', name: '工作' } as Section
  const filed = { sectionId: work.id }
  const all = [
    project('old', { lifecycle: 'retired', ...filed }),
    project('theirs', { role: 'develop' }),
    project('mine'),
    project('filed', filed),
    project('new', { lifecycle: 'draft', ...filed }),
  ]
  expect(inSidebarOrder(all, [work]).map((p) => String(p.id))).toEqual(['new', 'filed', 'mine', 'theirs', 'old'])
})

test('the terminal takes develop and the browser use, and only what the server offers is there', () => {
  const both = ['terminal', 'browser'] as const
  const of = (role: Project['role'], offered: readonly Tool[] = both) => toolsFor(project('p', { role }), offered)
  expect(of('owner')).toEqual(['terminal', 'browser'])
  expect(of('develop')).toEqual(['terminal', 'browser'])
  expect(of('use')).toEqual(['browser'])
  expect(of('view')).toEqual([])
  expect(of('owner', ['browser'])).toEqual(['browser'])
})
