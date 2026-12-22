import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { emptyFor, undeclared } from '../testing/about-projects'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld } from '../testing/world'
import { placesOf } from './belongings'

afterEach(cleanupTempDirs)

test('every table of aina.db that is about a project says which of its rows go with it (store/belongings.ts)', () => {
  const w = createWorld()
  expect(undeclared(w.aina.aina.db)).toEqual([])
  w.close()
})

test('a table somebody adds and forgets to declare is found', () => {
  const w = createWorld()
  const { db } = w.aina.aina
  db.run('CREATE TABLE new_named (project_id TEXT)')
  db.run('CREATE TABLE new_linked (x TEXT REFERENCES app_hosts(label))')
  db.run('CREATE TABLE new_goes_along (x TEXT REFERENCES app_hosts(label) ON DELETE CASCADE)')
  db.run('CREATE TABLE new_loose (user_id TEXT REFERENCES users(id))')
  expect(undeclared(db)).toEqual(['new_named', 'new_linked'])
  w.close()
})

test('a table that only goes along with another is asked for a row as well', async () => {
  const w = createWorld()
  const { db } = w.aina.aina
  const ann = w.user('小安')
  const [project, other] = [await w.createProject(ann, '旅行'), await w.createProject(ann, '別的')]
  db.run('CREATE TABLE new_goes_along (x TEXT REFERENCES projects(id) ON DELETE CASCADE)')
  db.run('INSERT INTO new_goes_along VALUES (?)', [other])
  expect(emptyFor(db, project)).toContain('new_goes_along')
  db.run('INSERT INTO new_goes_along VALUES (?)', [project])
  expect(emptyFor(db, project)).not.toContain('new_goes_along')
  w.close()
})

test('files that something else left among the people are nobody’s browser', () => {
  const w = createWorld()
  const { paths } = w.aina
  mkdirSync(join(paths.users, 'usr_a'), { recursive: true })
  writeFileSync(join(paths.users, '.DS_Store'), '')
  const id = w.unknownProjectId()
  const people = placesOf(paths, id).filter((p) => p.by === 'browser')
  expect(people.map((p) => p.path)).toEqual([join(paths.users, 'usr_a', 'browser', id)])
  w.close()
})
