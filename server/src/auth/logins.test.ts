import { afterEach, expect, test } from 'bun:test'
import { cleanupTempDirs } from '../testing/tmp'
import { createWorld } from '../testing/world'
import {
  completeSetup,
  describeDevice,
  firstRunSetupLink,
  issueLink,
  loginPolicy,
  redeemLoginLink,
  sessionFromLogin,
  setupLinkUsable,
  startLogin,
} from './logins'

afterEach(cleanupTempDirs)

const web = { kind: 'web' } as const
const browser = { userAgent: null, ip: null, devices: [] }
const later = (from: Date, ms: number) => new Date(from.getTime() + ms)

test('a login ends after the idle limit and after the absolute limit, even when used', () => {
  const w = createWorld()
  const ann = w.user('小安')
  const t0 = new Date()

  const idle = startLogin(w.aina.aina, ann.id, { kind: 'link' }, browser, t0)
  expect(sessionFromLogin(w.aina.aina, idle, web, later(t0, loginPolicy.idleMs - 1))).not.toBeNull()
  const usedAt = later(t0, loginPolicy.idleMs - 1)
  expect(sessionFromLogin(w.aina.aina, idle, web, later(usedAt, loginPolicy.idleMs))).toBeNull()

  const busy = startLogin(w.aina.aina, ann.id, { kind: 'link' }, browser, t0)
  for (let t = 0; t < loginPolicy.absoluteMs; t += loginPolicy.idleMs / 2) {
    expect(sessionFromLogin(w.aina.aina, busy, web, later(t0, t))).not.toBeNull()
  }
  expect(sessionFromLogin(w.aina.aina, busy, web, later(t0, loginPolicy.absoluteMs))).toBeNull()
  w.close()
})

test('a login link works once, within its lifetime, and only for an active account', () => {
  const w = createWorld()
  const ann = w.user('小安')
  const t0 = new Date()
  const link = issueLink(w.aina.aina, { purpose: 'login', userId: ann.id }, t0)
  expect(redeemLoginLink(w.aina.aina, link, browser, t0)).toBeString()
  expect(redeemLoginLink(w.aina.aina, link, browser, t0)).toBeNull()

  const stale = issueLink(w.aina.aina, { purpose: 'login', userId: ann.id }, t0)
  expect(redeemLoginLink(w.aina.aina, stale, browser, later(t0, loginPolicy.linkMs))).toBeNull()

  const disabled = issueLink(w.aina.aina, { purpose: 'login', userId: ann.id }, t0)
  w.aina.aina.disableUser(ann.id)
  expect(redeemLoginLink(w.aina.aina, disabled, browser, t0)).toBeNull()
  w.close()
})

test('a setup link creates one admin with a notes project, and only while no account exists', async () => {
  const w = createWorld()
  expect(firstRunSetupLink(w.aina.aina)).toBeString()
  const first = firstRunSetupLink(w.aina.aina) ?? ''
  const second = firstRunSetupLink(w.aina.aina) ?? ''
  const profile = { username: 'ann', displayName: '小安', timezone: 'Asia/Taipei' }

  const secret = completeSetup(w.aina.aina, first, profile, browser)
  expect(secret).toBeString()
  const session = sessionFromLogin(w.aina.aina, secret ?? '', web)
  expect(session).not.toBeNull()
  const admin = w.aina.aina.userByUsername('ann')
  expect(admin).toMatchObject({ name: '小安', isAdmin: true, timezone: 'Asia/Taipei' })

  expect(setupLinkUsable(w.aina.aina, second)).toBe(false)
  expect(completeSetup(w.aina.aina, second, { ...profile, username: 'bob' }, browser)).toBeNull()
  expect(w.aina.aina.userCount()).toBe(1)
  expect(firstRunSetupLink(w.aina.aina)).toBeNull()

  if (!session) throw new Error('unreachable')
  const projects = await w.ok<{ projects: { flavor: string }[] }>(session, 'projects.list', {})
  expect(projects.projects.map((p) => p.flavor)).toEqual(['notes'])
  w.close()
})

test('devices are described from the User-Agent', () => {
  expect(
    describeDevice(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    ),
  ).toBe('Safari · iOS')
  expect(
    describeDevice(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 Edg/130.0',
    ),
  ).toBe('Edge · Windows')
  expect(describeDevice('curl/8.7.1')).toBe('curl')
  expect(describeDevice(null)).toBe('未知裝置')
})
