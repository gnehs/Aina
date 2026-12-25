import type { LoginId, PushDeviceId, UserId } from '../core/ids'
import type { Language } from '../core/languages'
import type { PushKind } from '../core/push'
import type { Db } from './sqlite'

/** Why the last message did not arrive: the service could not be reached, or would not take it. */
export type PushProblem = 'unreachable' | 'refused'

export type PushDevice = {
  readonly id: PushDeviceId
  readonly userId: UserId
  readonly loginId: LoginId
  readonly endpoint: string
  readonly p256dh: string
  readonly auth: string
  readonly language: Language
  readonly createdAt: string
  readonly sentAt: string | null
  readonly problem: PushProblem | null
  /** What the login it came with calls itself. */
  readonly name: string
}

type Row = {
  id: PushDeviceId
  user_id: UserId
  login_id: LoginId
  endpoint: string
  p256dh: string
  auth: string
  language: Language
  created_at: string
  sent_at: string | null
  problem: PushProblem | null
  name: string
}
const toDevice = (r: Row): PushDevice => ({
  ...{ id: r.id, userId: r.user_id, loginId: r.login_id, endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth },
  ...{ language: r.language, createdAt: r.created_at, sentAt: r.sent_at, problem: r.problem, name: r.name },
})

const from = 'SELECT d.*, l.device AS name FROM push_devices d JOIN logins l ON l.id = d.login_id'

export function createPushTables(db: Db) {
  return {
    device: (id: PushDeviceId): PushDevice | null => {
      const r = db.get<Row>(`${from} WHERE d.id = ?`, [id])
      return r && toDevice(r)
    },
    devicesOf: (userId: UserId): PushDevice[] =>
      db.all<Row>(`${from} WHERE d.user_id = ? ORDER BY d.id DESC`, [userId]).map(toDevice),
    /** One browser has one: what this login or this address had before goes. */
    put(d: Omit<PushDevice, 'sentAt' | 'problem' | 'name'>): void {
      db.run('DELETE FROM push_devices WHERE login_id = ? OR endpoint = ?', [d.loginId, d.endpoint])
      db.run(
        `INSERT INTO push_devices (id, user_id, login_id, endpoint, p256dh, auth, language, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [d.id, d.userId, d.loginId, d.endpoint, d.p256dh, d.auth, d.language, d.createdAt],
      )
    },
    /** The same browser, on another login. */
    move: (from: LoginId, to: LoginId): void => {
      db.run('UPDATE push_devices SET login_id = ? WHERE login_id = ?', [to, from])
    },
    removeOf: (loginId: LoginId): void => {
      db.run('DELETE FROM push_devices WHERE login_id = ?', [loginId])
    },
    remove: (id: PushDeviceId): void => {
      db.run('DELETE FROM push_devices WHERE id = ?', [id])
    },
    /** The server's key changed: no message signed with the new one would be taken for any of them. */
    removeAll: (): void => {
      db.run('DELETE FROM push_devices')
    },
    arrived: (id: PushDeviceId, at: string): void => {
      db.run('UPDATE push_devices SET sent_at = ?, problem = NULL WHERE id = ?', [at, id])
    },
    failed: (id: PushDeviceId, problem: PushProblem): void => {
      db.run('UPDATE push_devices SET problem = ? WHERE id = ?', [problem, id])
    },
    muted: (userId: UserId): PushKind[] =>
      db.all<{ kind: PushKind }>('SELECT kind FROM push_muted WHERE user_id = ?', [userId]).map((r) => r.kind),
    setMuted(userId: UserId, kind: PushKind, muted: boolean): void {
      db.run(
        muted
          ? 'INSERT INTO push_muted (user_id, kind) VALUES (?, ?) ON CONFLICT DO NOTHING'
          : 'DELETE FROM push_muted WHERE user_id = ? AND kind = ?',
        [userId, kind],
      )
    },
  }
}
