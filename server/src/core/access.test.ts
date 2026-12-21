import { describe, expect, test } from 'bun:test'
import { atLeast, type DecideInput, decide, type GrantRole, type ProjectFacts, type Role, roles } from './access'
import type { Actor } from './actor'
import type { AgentId, LoginId, ProjectId, TokenId, UserId } from './ids'
import type { ProjectFlavor } from './lifecycle'

const owner = 'usr_OWNER' as UserId
const member = 'usr_MEMBER' as UserId
const here = 'prj_HERE' as ProjectId
const elsewhere = 'prj_ELSEWHERE' as ProjectId
const project = (flavor: ProjectFlavor = 'normal', memberAgents = false): ProjectFacts => ({
  id: here,
  name: 'p',
  owner,
  flavor,
  lifecycle: 'active',
  icon: null,
  createdByAgent: null,
  memberAgents,
})

const human = (userId: UserId): Actor => ({ kind: 'human', userId, loginId: 'lgn_test' as LoginId })
const agent = (ownerId: UserId, tokenProjects: 'all' | ProjectId[] = 'all'): Actor => ({
  kind: 'agent',
  agentId: 'agt_A' as AgentId,
  owner: ownerId,
  tokenId: 'tok_T' as TokenId,
  tokenProjects: tokenProjects === 'all' ? 'all' : new Set(tokenProjects),
  canCreateProjects: false,
})
const automation = (by: UserId, p: ProjectId, ceiling: Role): Actor => ({
  kind: 'automation',
  source: 'cron',
  authorizedBy: by,
  project: p,
  ceiling,
})

const input = (actor: Actor, o: Partial<Omit<DecideInput, 'actor'>> = {}): DecideInput => ({
  actor,
  project: project(),
  actorGrant: null,
  principalGrant: null,
  principalActive: true,
  ...o,
})
const roleOf = (i: DecideInput) => {
  const d = decide(i)
  return d.allow ? d.role : 'deny'
}

describe('decide: named cases', () => {
  const cases: [string, DecideInput, Role | 'deny'][] = [
    ['owner human', input(human(owner)), 'owner'],
    ['member with use', input(human(member), { principalGrant: 'use', actorGrant: 'use' }), 'use'],
    ['member without grant', input(human(member)), 'deny'],
    ['disabled owner', input(human(owner), { principalActive: false }), 'deny'],
    ['owner agent, develop grant', input(agent(owner), { actorGrant: 'develop' }), 'develop'],
    ['owner agent, no grant of its own', input(agent(owner)), 'deny'],
    [
      'member agent capped by its person',
      input(agent(member), { project: project('normal', true), actorGrant: 'develop', principalGrant: 'view' }),
      'view',
    ],
    [
      'member agent while members may not bring agents',
      input(agent(member), { actorGrant: 'develop', principalGrant: 'develop' }),
      'deny',
    ],
    [
      'agent whose person lost access',
      input(agent(member), { project: project('normal', true), actorGrant: 'use', principalGrant: null }),
      'deny',
    ],
    ['agent token scoped to another project', input(agent(owner, [elsewhere]), { actorGrant: 'use' }), 'deny'],
    ['agent token scoped to this project', input(agent(owner, [here]), { actorGrant: 'use' }), 'use'],
    ['automation capped by ceiling', input(automation(owner, here, 'use')), 'use'],
    ['automation never reaches owner', input(automation(owner, here, 'owner')), 'develop'],
    ['automation for another project', input(automation(owner, elsewhere, 'use')), 'deny'],
    ['notes: owner', input(human(owner), { project: project('notes') }), 'owner'],
    [
      'notes: a member even with a grant',
      input(human(member), { project: project('notes'), principalGrant: 'use' }),
      'deny',
    ],
    [
      'notes: owner agent with explicit grant',
      input(agent(owner), { project: project('notes'), actorGrant: 'use' }),
      'use',
    ],
    ['notes: owner agent without grant', input(agent(owner), { project: project('notes') }), 'deny'],
  ]
  for (const [name, i, expected] of cases) test(name, () => expect(roleOf(i)).toBe(expected))
})

describe('decide: properties over every combination', () => {
  const grants: (GrantRole | null)[] = [null, 'view', 'use', 'develop']
  const actors = (principal: UserId): Actor[] => [
    human(principal),
    agent(principal),
    agent(principal, [here]),
    agent(principal, [elsewhere]),
    ...roles.map((r) => automation(principal, here, r)),
    automation(principal, elsewhere, 'develop'),
  ]
  const all: DecideInput[] = []
  for (const principal of [owner, member])
    for (const actor of actors(principal))
      for (const flavor of ['normal', 'notes'] as const)
        for (const memberAgents of [false, true])
          for (const principalGrant of grants)
            for (const actorGrant of grants)
              for (const principalActive of [true, false])
                all.push({ actor, project: project(flavor, memberAgents), principalGrant, actorGrant, principalActive })

  const principalRole = (i: DecideInput): Role | null => {
    const p =
      i.actor.kind === 'human' ? i.actor.userId : i.actor.kind === 'agent' ? i.actor.owner : i.actor.authorizedBy
    return p === owner ? 'owner' : i.principalGrant
  }

  test(`checked ${all.length} combinations`, () => expect(all.length).toBeGreaterThan(1000))

  test('no actor exceeds the role of the person behind it', () => {
    const bad = all.filter((i) => {
      const d = decide(i)
      const ceiling = principalRole(i)
      return d.allow && (ceiling === null || !atLeast(ceiling, d.role))
    })
    expect(bad).toEqual([])
  })

  test('only humans can be owner', () => {
    expect(all.filter((i) => i.actor.kind !== 'human' && roleOf(i) === 'owner')).toEqual([])
  })

  test('an inactive principal is always denied', () => {
    expect(all.filter((i) => !i.principalActive && decide(i).allow)).toEqual([])
  })

  test("nobody but the owner's own identities enters a notes project", () => {
    const bad = all.filter((i) => {
      if (i.project.flavor !== 'notes' || !decide(i).allow) return false
      const p =
        i.actor.kind === 'human' ? i.actor.userId : i.actor.kind === 'agent' ? i.actor.owner : i.actor.authorizedBy
      return p !== owner
    })
    expect(bad).toEqual([])
  })

  test('an agent needs its own grant and a token that covers the project', () => {
    const bad = all.filter((i) => {
      if (i.actor.kind !== 'agent' || !decide(i).allow) return false
      return i.actorGrant === null || (i.actor.tokenProjects !== 'all' && !i.actor.tokenProjects.has(here))
    })
    expect(bad).toEqual([])
  })

  test("a member's agent gets in only while the project lets members bring agents", () => {
    const bad = all.filter(
      (i) => i.actor.kind === 'agent' && principalRole(i) !== 'owner' && !i.project.memberAgents && decide(i).allow,
    )
    expect(bad).toEqual([])
  })

  test('only humans see agent-hidden nodes', () => {
    const bad = all.filter((i) => {
      const d = decide(i)
      return d.allow && d.visibility.hideAgentHidden !== (i.actor.kind !== 'human')
    })
    expect(bad).toEqual([])
  })
})
