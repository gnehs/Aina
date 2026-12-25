import { describe, expect, test } from 'bun:test'
import type { Project, ProjectId } from '../domain'
import { sectionsFor, shownSection } from '../ui/project-settings/sections'
import { projectSections, projectSettingsOfPath, projectSettingsPath } from './projectSettings'

const projectId = 'p 1' as ProjectId
const as = (role: string, lifecycle = 'active') => ({ id: projectId, role, lifecycle }) as Project

describe('the address of a project’s settings', () => {
  test('each section has one, and it leads back to it', () => {
    for (const section of projectSections)
      expect(projectSettingsOfPath(projectSettingsPath({ projectId, section }))).toEqual({ projectId, section })
    expect(projectSections.map((section) => projectSettingsPath({ projectId: 'a' as ProjectId, section }))).toEqual([
      '/p/a/settings',
      '/p/a/settings/members',
      '/p/a/settings/links',
      '/p/a/passwords',
    ])
  })

  test('the old address of the password manager is its section', () => {
    expect(projectSettingsOfPath('/p/a/passwords')).toEqual({ projectId: 'a' as ProjectId, section: 'passwords' })
  })

  test('other addresses are not settings', () => {
    for (const path of ['/', '/settings', '/p/a', '/p/a/files', '/p/a/files/settings', '/p/a/settings/nothing'])
      expect(projectSettingsOfPath(path)).toBeNull()
  })
})

describe('who has which section', () => {
  test('by role, archived or not', () => {
    expect(sectionsFor(as('owner'))).toEqual(['general', 'members', 'links', 'passwords'])
    expect(sectionsFor(as('owner', 'retired'))).toEqual(['general', 'members', 'links', 'passwords'])
    expect(sectionsFor(as('develop'))).toEqual(['general', 'members', 'passwords'])
    expect(sectionsFor(as('use'))).toEqual(['general', 'members'])
    expect(sectionsFor(as('view'))).toEqual(['general', 'members'])
  })

  test('one that is not theirs shows the first', () => {
    expect(shownSection(as('view'), 'passwords')).toBe('general')
    expect(shownSection(as('develop'), 'links')).toBe('general')
    expect(shownSection(as('develop'), 'passwords')).toBe('passwords')
    expect(shownSection(as('owner'), 'links')).toBe('links')
  })
})
