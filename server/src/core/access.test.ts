import { describe, expect, test } from 'bun:test'
import {
  type AgentAccess,
  agentAccesses,
  agentScopes,
  atLeast,
  type DecideInput,
  decide,
  type GrantRole,
  type ProjectFacts,
  type Role,
  roles,
  viewLinkOpen,
} from './access'
import { type Actor, principalOf } from './actor'
import type { AgentId, LoginId, ProjectId, TokenId, UserId } from './ids'

const owner = 'usr_OWNER' as UserId
const member = 'usr_MEMBER' as UserId
const here = 'prj_HERE' as ProjectId
const elsewhere = 'prj_ELSEWHERE' as ProjectId
const project = (memberAgents = false): ProjectFacts => ({
  id: here,
  name: 'p',
  owner,
  lifecycle: 'active',
  icon: null,
  createdByAgent: null,
  memberAgents,
  appsLiveFrom: null,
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
  principalGrant: null,
  agentAccess: { principal: 'write', owner: 'write' },
  ownProjects: { scope: 'all', set: null },
  principalActive: true,
  ...o,
})
const both = (access: AgentAccess) => ({ principal: access, owner: access })
const broughtIn = { project: project(true) }
const listed = (set: AgentAccess | null): DecideInput['ownProjects'] => ({ scope: 'listed', set })
const roleOf = (i: DecideInput) => {
  const d = decide(i)
  return d.allow ? d.role : 'deny'
}

describe('decide: named cases', () => {
  const cases: [string, DecideInput, Role | 'deny'][] = [
    ['owner human', input(human(owner)), 'owner'],
    ['member with use', input(human(member), { principalGrant: 'use' }), 'use'],
    ['member without grant', input(human(member)), 'deny'],
    ['disabled owner', input(human(owner), { principalActive: false }), 'deny'],
    ['owner of a project private to agents', input(human(owner), { agentAccess: both('private') }), 'owner'],
    ['owner agent, nothing set', input(agent(owner)), 'develop'],
    ['owner agent, read', input(agent(owner), { agentAccess: both('read') }), 'view'],
    ['owner agent, private', input(agent(owner), { agentAccess: both('private') }), 'deny'],
    ['member agent, nothing set', input(agent(member), { ...broughtIn, principalGrant: 'use' }), 'use'],
    ['member agent where members may not bring agents', input(agent(member), { principalGrant: 'develop' }), 'deny'],
    ['agent whose person lost access', input(agent(member), broughtIn), 'deny'],
    [
      'member agent, read by its person',
      input(agent(member), {
        ...broughtIn,
        principalGrant: 'develop',
        agentAccess: { principal: 'read', owner: 'write' },
      }),
      'view',
    ],
    [
      'member agent, private by the owner',
      input(agent(member), {
        ...broughtIn,
        principalGrant: 'develop',
        agentAccess: { principal: 'write', owner: 'private' },
      }),
      'deny',
    ],
    ['agent kept to some projects, this one not', input(agent(owner), { ownProjects: listed(null) }), 'deny'],
    [
      'agent kept to some projects, this one among them',
      input(agent(owner), { ownProjects: listed('write') }),
      'develop',
    ],
    ['agent with this one read', input(agent(owner), { ownProjects: listed('read') }), 'view'],
    [
      'what is set for one agent loosens nothing',
      input(agent(owner), { ownProjects: listed('write'), agentAccess: both('private') }),
      'deny',
    ],
    ['agent token scoped to another project', input(agent(owner, [elsewhere])), 'deny'],
    ['agent token scoped to this project', input(agent(owner, [here])), 'develop'],
    ['agent token scoped to a private project', input(agent(owner, [here]), { agentAccess: both('private') }), 'deny'],
    ['automation capped by ceiling', input(automation(owner, here, 'use')), 'use'],
    ['automation never reaches owner', input(automation(owner, here, 'owner')), 'develop'],
    ['automation for another project', input(automation(owner, elsewhere, 'use')), 'deny'],
    ['automation in a private project', input(automation(owner, here, 'use'), { agentAccess: both('private') }), 'use'],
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
      for (const memberAgents of [false, true])
        for (const principalGrant of grants)
          for (const own of agentAccesses)
            for (const ofOwner of agentAccesses)
              for (const principalActive of [true, false])
                for (const scope of agentScopes)
                  for (const set of [null, ...agentAccesses]) {
                    all.push({
                      actor,
                      project: project(memberAgents),
                      principalGrant,
                      agentAccess: { principal: own, owner: ofOwner },
                      ownProjects: { scope, set },
                      principalActive,
                    })
                  }

  const principalRole = (i: DecideInput): Role | null => {
    const p = principalOf(i.actor)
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

  test('an agent needs a token that covers the project', () => {
    const covers = ({ actor }: DecideInput) =>
      actor.kind !== 'agent' || actor.tokenProjects === 'all' || actor.tokenProjects.has(here)
    expect(all.filter((i) => decide(i).allow && !covers(i))).toEqual([])
  })

  test('private by its person or by the owner keeps an agent out, and read by either keeps it from changing', () => {
    const agents = all.filter((i) => i.actor.kind === 'agent')
    const says = ({ agentAccess: a }: DecideInput, access: AgentAccess) => a.principal === access || a.owner === access
    expect(agents.filter((i) => says(i, 'private') && decide(i).allow)).toEqual([])
    expect(agents.filter((i) => says(i, 'read') && !['view', 'deny'].includes(roleOf(i)))).toEqual([])
  })

  test('what is set for agents changes nothing for people and automations', () => {
    const others = all.filter((i) => i.actor.kind !== 'agent')
    const unbound = { agentAccess: both('write'), ownProjects: { scope: 'all', set: null } } as const
    expect(others.filter((i) => roleOf(i) !== roleOf({ ...i, ...unbound }))).toEqual([])
  })

  test("one agent's own settings only ever narrow what it would hold without them", () => {
    const wider = all.filter((i) => {
      const without = decide({ ...i, ownProjects: { scope: 'all', set: null } })
      const d = decide(i)
      return d.allow && (!without.allow || !atLeast(without.role, d.role))
    })
    expect(wider).toEqual([])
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

describe("viewLinkOpen: a view link is its owner's to give", () => {
  test('it opens while the person who made it owns the project and may log in, archived or not', () => {
    const archived: ProjectFacts = { ...project(), lifecycle: 'retired' }
    expect(viewLinkOpen(project(), owner, true)).toBe(true)
    expect(viewLinkOpen(archived, owner, true)).toBe(true)
    expect(viewLinkOpen(project(), owner, false)).toBe(false)
    expect(viewLinkOpen(project(), member, true)).toBe(false)
  })
})
