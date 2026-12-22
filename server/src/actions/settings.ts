/**
 * The server's settings, for its admins. The table of core/settings.ts says what each is and which values
 * it may have; this adds what only a running server knows: whether a change would keep someone out, whether
 * the identity service answers, and what is in use.
 *
 * Whatever is easy to miss is asked first: `update` answers with `warnings` and saves nothing until the
 * same change comes with their ids in `accept`.
 */
import type { Actor, Session } from '../core/actor'
import { type ClientAddress, clientAddress } from '../core/client-address'
import { fail } from '../core/errors'
import type { LoginId, UserId } from '../core/ids'
import {
  isSettingId,
  type SettingId,
  type SettingTexts,
  type SettingValue,
  settingIds,
  settingRow,
  settingWords,
  startupSettings,
  startupWords,
  togetherWrong,
} from '../core/settings'
import { text } from '../core/text'
import { activeAdmin, ssoOnly } from '../store/account-state'
import type { AinaDb } from '../store/aina-db'
import type { ServerSettings, SettingNow } from '../store/server-settings'
import type { SettingChange, SettingChanger } from '../store/settings'
import type { Browser } from './browser'
import type { RequestFrom } from './define'
import type { Terminal } from './terminal'

/** null: back to what it is without a page. */
export type SettingChanges = ReadonlyMap<SettingId, string | null>
export type SettingsAfter = <I extends SettingId>(id: I) => SettingValue<I>
export type WarningId = keyof typeof text.settings.warnings
export type Warning = { readonly id: WarningId; readonly text: string }

export type SsoProbe = {
  readonly issuer: 'ok' | 'unreachable' | 'other_issuer' | 'no_keys'
  readonly client: 'accepted' | 'rejected' | 'unknown'
}
export type SsoTried = {
  readonly username: string | null
  readonly displayName: string | null
  readonly account: 'mine' | 'other' | 'none'
  readonly admin: boolean | null
}
/** SSO with settings that are not saved (auth/sso-now.ts). `origin` is where the person has Aina open. */
export type SsoTrial = {
  probe(after: SettingsAfter, origin: string): Promise<SsoProbe>
  begin(after: SettingsAfter, changes: SettingChanges, loginId: LoginId): string
  read(draft: string, loginId: LoginId): { readonly changes: SettingChanges; readonly tried: SsoTried | null } | null
  drop(draft: string): void
}

export type SettingsAdminDeps = {
  readonly aina: AinaDb
  readonly settings: ServerSettings
  readonly trial: SsoTrial
  readonly browser: Browser
  readonly terminal: Terminal
  /** The name passkeys belong to when Aina is open at these. */
  readonly rpId: (origins: readonly string[]) => string | null
  /** Where Aina answers with these: with none, this machine's own names. */
  readonly openAt: (origins: readonly string[]) => readonly string[]
  /** What the environment and this process say of what only the start decides. A secret is null. */
  readonly startup: () => readonly { readonly name: string; readonly value: string | null }[]
  /** What the programs beside aina have in an environment of their own. null: they have aina's. */
  readonly given: () => Promise<Readonly<Record<'browser' | 'terminal', SettingTexts | null>>>
  /** Free space where projects work, in bytes. */
  readonly freeBytes: () => number
}

const words = text.settings
/** With one of these changed it is another identity service, or another client of it. */
export const ssoConnection = ['sso.issuer', 'sso.client_id', 'sso.client_secret'] as const
/** SSO alone was confirmed with one identity service, and with these changes it is another. */
export function endSsoOnly(aina: AinaDb, changes: SettingChanges, by: SettingChanger, at: string): void {
  if (!ssoConnection.some((id) => changes.has(id)) || !aina.setting('sso_only')) return
  aina.setSetting('sso_only', '')
  aina.settings.note({ key: 'login.sso_only', change: 'set', before: 'on', after: 'off', at }, by)
}
const isSecret = (id: SettingId) => settingRow(id).type.kind === 'secret'
const changesShown = 100

/** As people read it: with its unit, and in words where it is a choice. */
export function sayValue(id: SettingId, written: string): string {
  const { type } = settingRow(id)
  if (!written) return words.emptyValue
  if (type.kind === 'number') return `${written} ${words.units[type.unit]}`
  if (type.kind === 'switch') return written === 'on' ? words.switches.on : words.switches.off
  if (type.kind === 'choice') return words.choices[written as keyof typeof words.choices]
  return written.replaceAll(',', '、')
}
const otherLabel = (key: string) => (words.others as Readonly<Record<string, string>>)[key] ?? key
/** What happened to it, in words. Of a secret nothing was written down but that. */
function sayChange({ key, change, before, after }: SettingChange): string {
  const { said } = words
  if (change === 'replaced' || change === 'cleared') return said[change]
  if (key === 'network.open_address') return after === null ? said.closed(before ?? '') : said.opened(after)
  const say = (v: string | null) =>
    v === null ? '' : isSettingId(key) ? sayValue(key, v) : v === 'on' ? words.switches.on : words.switches.off
  return change === 'reset' ? said.reset(say(before)) : said.set(say(before), say(after))
}

export function createSettingsAdmin(deps: SettingsAdminDeps) {
  const { aina, settings } = deps
  const adminOf = ({ actor }: Session) =>
    actor.kind === 'human' && activeAdmin(aina, actor.userId) ? actor : fail.notFound()
  const problem = (id: SettingId, message: string) => fail.invalid([{ path: id, message }])

  /** Keys and values as a page sends them, read the one way they are written. */
  function readChanges(raw: Readonly<Record<string, string | null>>): Map<SettingId, string | null> {
    const changes = new Map<SettingId, string | null>()
    const wrong: { path: string; message: string }[] = []
    for (const [id, given] of Object.entries(raw)) {
      if (!isSettingId(id)) return fail.notFound()
      if (given === null) {
        const name = settings.unreadable(id)
        if (name) wrong.push({ path: id, message: words.problems.badEnv(name) })
        changes.set(id, null)
        continue
      }
      const read = settingRow(id).type.read(given)
      if ('problem' in read) wrong.push({ path: id, message: read.problem })
      else changes.set(id, read.text)
    }
    if (wrong.length) fail.invalid(wrong)
    return changes
  }
  /** Without those that change nothing, so they neither warn nor leave a record. */
  const onlyReal = (changes: Map<SettingId, string | null>) => {
    for (const [id, to] of changes) {
      const now = settings.now(id)
      const same = to === null ? now.from !== 'stored' : now.from === 'stored' && now.text === to
      if (same && !(isSecret(id) && to)) changes.delete(id)
    }
    return changes
  }

  /**
   * A stored secret goes to the identity service it was given for and to no other. Whoever has an admin's
   * login could otherwise name a server of their own and have it sent there.
   */
  function guardSecret(changes: SettingChanges, after: SettingsAfter) {
    const to = after('sso.issuer')
    if (!to || !after('sso.client_secret') || changes.get('sso.client_secret')) return
    const stored = changes.get('sso.client_secret') === undefined && settings.now('sso.client_secret').from === 'stored'
    const meantFor = stored ? settings.now('sso.issuer').text : settings.underneath('sso.issuer').text
    if (!meantFor || new URL(meantFor).origin !== new URL(to).origin) {
      problem('sso.client_secret', words.problems.secretForNewIssuer)
    }
  }

  const passkeysWork = (after: SettingsAfter) => {
    const [from, to] = [deps.rpId(deps.openAt(settings.value('origins'))), deps.rpId(deps.openAt(after('origins')))]
    return { from, to, still: from !== null && from === to }
  }
  /** Whether the account could log in by itself once this is saved. SSO-only ends with a new connection. */
  function canGetIn(userId: UserId, after: SettingsAfter, only: boolean): boolean {
    const issuer = after('sso.client_id') ? after('sso.issuer') : null
    if (issuer && aina.identities.ofUser(issuer, userId)) return true
    if (only) return false
    if (passkeysWork(after).still && aina.passkeysOf(userId).length > 0) return true
    return aina.user(userId)?.hasPassword === true && aina.setting('password_login') === 'on'
  }

  async function check(changes: SettingChanges, me: UserId, from: RequestFrom | null): Promise<Warning[]> {
    const after = settings.after(changes)
    const warnings: Warning[] = []
    const w = words.warnings
    const touches = (...ids: readonly SettingId[]) => ids.some((id) => changes.has(id))

    const pages = new Set([...changes.keys()].map(pageOf))
    const together = Object.entries(togetherWrong(after)).filter(([id]) => isSettingId(id) && pages.has(pageOf(id)))
    if (together.length) fail.invalid(together.map(([path, message]) => ({ path, message })))

    if (touches('origins')) {
      const here = from?.origin ?? null
      if (!here || !deps.openAt(after('origins')).includes(here)) {
        problem('origins', words.problems.withoutCurrent(here ?? ''))
      }
      const { from: was, to, still } = passkeysWork(after)
      const holders = aina.users().filter((u) => aina.passkeysOf(u.id).length > 0)
      const keys = holders.reduce((n, u) => n + aina.passkeysOf(u.id).length, 0)
      if (was && !still && keys) warnings.push({ id: 'passkeys', text: w.passkeys(holders.length, keys, was, to) })
    }
    if (touches('trusted_proxies') && !seenWith(from, after).known) {
      warnings.push({ id: 'proxiesUnknown', text: w.proxiesUnknown })
    }

    const issuerNow = settings.value('sso.client_id') ? settings.value('sso.issuer') : null
    const issuerAfter = after('sso.client_id') ? after('sso.issuer') : null
    const only = ssoOnly(aina, issuerNow)
    if (touches(...ssoConnection)) {
      guardSecret(changes, after)
      if (issuerAfter && from?.origin) {
        const { issuer, client } = await deps.trial.probe(after, from.origin)
        if (issuer !== 'ok') problem('sso.issuer', words.problems.ssoIssuer[issuer])
        if (client === 'rejected') problem('sso.client_id', words.problems.ssoRejected)
      } else if (issuerAfter) problem('sso.issuer', words.problems.ssoIssuer.unreachable)
      if (only) warnings.push({ id: 'ssoOnlyEnds', text: w.ssoOnlyEnds })
      if (issuerNow && !issuerAfter) {
        const linked = aina.users().filter((u) => aina.identities.ofUser(issuerNow, u.id)).length
        if (linked) warnings.push({ id: 'ssoOff', text: w.ssoOff(linked) })
      }
    }
    if (touches('sso.issuer') && issuerAfter && !isSafeIssuer(issuerAfter)) {
      warnings.push({ id: 'insecureIssuer', text: w.insecureIssuer })
    }
    if (touches('origins', ...ssoConnection)) {
      const onlyAfter = only && !touches(...ssoConnection)
      const shutOut = aina
        .users()
        .filter((u) => !u.disabled && canGetIn(u.id, settings.value, only) && !canGetIn(u.id, after, onlyAfter))
      if (shutOut.some((u) => u.id === me)) {
        problem(changes.has('origins') ? 'origins' : 'sso.issuer', words.problems.lockedOut)
      }
      if (shutOut.length) warnings.push({ id: 'withoutWayIn', text: w.withoutWayIn(shutOut.map((u) => u.name)) })
    }

    if (changes.has('browser.on') && !after('browser.on') && settings.value('browser.on')) {
      const running = deps.browser.running()
      if (running) warnings.push({ id: 'browsersClose', text: w.browsersClose(running) })
    }
    if (changes.has('terminal.on') && after('terminal.on') !== settings.value('terminal.on')) {
      if (!after('terminal.on')) {
        const running = deps.terminal.running()
        if (running) warnings.push({ id: 'commandsStop', text: w.commandsStop(running) })
      } else if (deps.terminal.absent) problem('terminal.on', words.problems.noProgram)
      else if (process.platform === 'darwin') warnings.push({ id: 'macTerminal', text: w.macTerminal })
    }
    if (touches('terminal.min_free_mb')) {
      const free = Math.floor(deps.freeBytes() / 1024 ** 2)
      if (after('terminal.min_free_mb') >= free) problem('terminal.min_free_mb', words.problems.moreThanFree(free))
    }
    return warnings
  }

  const seenWith = (from: RequestFrom | null, value: SettingsAfter): ClientAddress =>
    clientAddress(from?.headers ?? new Headers(), from?.connection ?? null, value('trusted_proxies'))

  /** What counts for a setting of a program beside aina: its own environment, where a page set nothing. */
  const nowFor = (id: SettingId, told: Readonly<Record<'browser' | 'terminal', SettingTexts | null>>): SettingNow => {
    const now = settings.now(id)
    const { by } = settingRow(id)
    const user = by.includes('aina') ? null : by.find((b) => b !== 'aina')
    const given = user && now.from !== 'stored' ? told[user] : null
    if (!given) return now
    const own = given[id]
    return own === undefined ? { text: settingRow(id).default, from: 'default' } : { text: own, from: 'env' }
  }

  async function list(session: Session, from: RequestFrom | null) {
    adminOf(session)
    const told = await deps.given()
    const seen = seenWith(from, settings.value)
    return {
      problems: [
        ...settings.problems(),
        ...(settings.value('sso.issuer') && !settings.value('sso.client_id') ? [words.ssoIncomplete] : []),
      ],
      settings: settingIds.map((id) => {
        const { page, type, applies, env, advanced } = settingRow(id)
        const now = nowFor(id, told)
        const under = now.from === 'stored' ? settings.underneath(id) : now
        const secret = isSecret(id)
        return {
          id,
          page,
          label: settingWords[id].label,
          help: settingWords[id].help,
          kind: type.kind,
          unit: type.kind === 'number' ? words.units[type.unit] : null,
          min: type.kind === 'number' ? type.min : null,
          max: type.kind === 'number' ? type.max : null,
          options:
            type.kind === 'choice'
              ? type.options.map((value) => ({ value, label: words.choices[value as keyof typeof words.choices] }))
              : null,
          advanced: advanced === true,
          /** Of a secret only whether there is one: `set` or nothing. */
          value: secret ? (now.text ? 'set' : '') : now.text,
          /** What it is when nobody says anything, in words. */
          standard: sayValue(id, settingRow(id).default),
          from: now.from,
          /** What it goes back to, in words. */
          otherwise: secret ? (under.text ? words.secretSet : words.emptyValue) : sayValue(id, under.text),
          otherwiseFrom: under.from,
          /** Only when it is not at once. */
          applies: applies === 'now' ? null : words.applies[applies],
          env,
        }
      }),
      startup: startupShown(),
      here: { origin: from?.origin ?? null, address: seen.ip, known: seen.known },
    }
  }

  function startupShown() {
    const said = new Map(deps.startup().map((s) => [s.name, s.value]))
    return Object.entries(startupSettings).flatMap(([id, { env, shown }]) => {
      const values = env.flatMap((name) => {
        const value = said.get(name)
        return value === undefined ? [] : [{ name, value: value ?? words.secretSet }]
      })
      const { label, why } = startupWords[id as keyof typeof startupWords]
      return shown && values.length ? [{ id, label, why, values }] : []
    })
  }

  const byName = (actor: Extract<Actor, { kind: 'human' }>) => ({
    userId: actor.userId,
    name: aina.user(actor.userId)?.name ?? actor.userId,
  })
  const originOf = (from: RequestFrom | null) => from?.origin ?? fail.notAllowed(words.problems.onlyInBrowser)

  return {
    list,

    async update(
      session: Session,
      from: RequestFrom | null,
      input: { changes: Readonly<Record<string, string | null>>; draft: string | null; accept: readonly string[] },
    ) {
      const actor = adminOf(session)
      const draft = input.draft === null ? null : deps.trial.read(input.draft, actor.loginId)
      if (input.draft !== null && !draft) fail.notAllowed(words.problems.draftGone)
      const changes = onlyReal(new Map([...(draft?.changes ?? []), ...readChanges(input.changes)]))
      const warnings = await check(changes, actor.userId, from)
      if (warnings.some((w) => !input.accept.includes(w.id))) return { saved: false as const, warnings, now: null }
      // The checks may have waited for the identity service. An admin who no longer is one saves nothing.
      adminOf(session)
      aina.transaction(() => {
        const at = new Date().toISOString()
        settings.save(changes, byName(actor), at)
        endSsoOnly(aina, changes, byName(actor), at)
      })
      if (input.draft !== null) deps.trial.drop(input.draft)
      return { saved: true as const, warnings: [], now: await list(session, from) }
    },

    /** Which address Aina would take this very request to come from. */
    previewProxies(session: Session, from: RequestFrom | null, value: string) {
      adminOf(session)
      const after = settings.after(readChanges({ trusted_proxies: value }))
      const { known, ip } = seenWith(from, after)
      return { known, address: ip }
    },

    /** Asks the identity service about settings that are not saved, and keeps them for a login to try. */
    async testSso(
      session: Session,
      from: RequestFrom | null,
      input: { changes: Readonly<Record<string, string | null>>; draft: string | null },
    ) {
      const actor = adminOf(session)
      const origin = originOf(from)
      const before = input.draft === null ? null : deps.trial.read(input.draft, actor.loginId)
      const changes = new Map([...(before?.changes ?? []), ...readChanges(input.changes)])
      if ([...changes.keys()].some((id) => !id.startsWith('sso.'))) fail.notFound()
      const after = settings.after(changes)
      if (!after('sso.issuer')) problem('sso.issuer', words.problems.empty)
      if (!after('sso.client_id')) problem('sso.client_id', words.problems.clientId)
      guardSecret(changes, after)
      const { issuer, client } = await deps.trial.probe(after, origin)
      const ok = issuer === 'ok' && client !== 'rejected'
      return {
        ok,
        message:
          issuer !== 'ok'
            ? words.problems.ssoIssuer[issuer]
            : client === 'rejected'
              ? words.problems.ssoRejected
              : words.probed[client],
        /** Names these settings to `/auth/sso/start` and to `update`. */
        draft: ok ? deps.trial.begin(after, changes, actor.loginId) : null,
        callback: `${origin}/auth/sso/callback`,
      }
    },

    /** What a login with a draft found. The draft's secret is only said to be there. */
    ssoDraft(session: Session, id: string) {
      const actor = adminOf(session)
      const draft = deps.trial.read(id, actor.loginId)
      if (!draft) return { draft: null }
      const changes = Object.fromEntries([...draft.changes].map(([k, v]) => [k, isSecret(k) && v ? 'set' : v] as const))
      return { draft: { changes, tried: draft.tried } }
    },

    changes(session: Session) {
      adminOf(session)
      return {
        changes: aina.settings.changes(changesShown).map((c) => ({
          id: c.id,
          label: isSettingId(c.key) ? settingWords[c.key].label : otherLabel(c.key),
          what: sayChange(c),
          /** null: a server command. */
          by: c.by,
          at: c.at,
        })),
      }
    },
  }
}
const pageOf = (id: SettingId) => settingRow(id).page
/** Whoever sits between could answer in the identity service's name. This machine itself has nobody between. */
export const isSafeIssuer = (issuer: string) =>
  /^https:|^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(issuer)

export type SettingsAdmin = ReturnType<typeof createSettingsAdmin>
