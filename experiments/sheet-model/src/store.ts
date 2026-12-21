// Stand-in for the foundation's committer (docs/decisions/04-foundation-design.md points 4 to 8):
// writes only through put/del, one project clock, before/after per written row, conflict on
// written + depended rows, generic undo by value comparison. Just enough to count and time.
import { Database } from 'bun:sqlite';

export type PkVal = string | number;
export type Pk = Record<string, PkVal>;
type ColType = 'TEXT' | 'INTEGER';
interface TableDef { pk: Array<[string, ColType]>; tracked: boolean }

export class Conflict extends Error {
  constructor(public rows: string[]) { super(`conflict on ${rows.length} rows: ${rows.slice(0, 3).join(' ')}`); }
}

/** Key-sorted JSON so value comparison is byte comparison. */
export const stable = (v: unknown): string => JSON.stringify(v, (_k, x) =>
  x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x);

export interface LogEntry { tbl: string; pk: string; before: string | null; after: string | null }
export interface WriteMeta { actor: string; via?: string; readClock: number }
export interface WriteResult { tx: number; rows: number; logBytes: number }

export class Store {
  db: Database;
  private tables = new Map<string, TableDef>();

  constructor(path = ':memory:', fresh = true) {
    this.db = new Database(path);
    this.db.run('PRAGMA journal_mode = WAL');
    this.db.run('PRAGMA synchronous = NORMAL');
    if (fresh) {
      this.db.run('CREATE TABLE meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL)');
      this.db.run("INSERT INTO meta VALUES ('clock', 0)");
      this.db.run(`CREATE TABLE change_log (id INTEGER PRIMARY KEY, tx INTEGER NOT NULL, actor TEXT NOT NULL, via TEXT,
        tbl TEXT NOT NULL, pk TEXT NOT NULL, before TEXT, after TEXT)`);
      this.db.run('CREATE INDEX change_log_tx ON change_log (tx)');
      this.db.run('CREATE INDEX change_log_pk ON change_log (tbl, pk)');
    }
  }

  define(name: string, pk: Array<[string, ColType]>, tracked = true) {
    this.tables.set(name, { pk, tracked });
    const cols = pk.map(([n, t]) => `${n} ${t} NOT NULL`).join(', ');
    this.db.run(`CREATE TABLE IF NOT EXISTS ${name} (${cols}, data TEXT NOT NULL, _rev INTEGER NOT NULL, PRIMARY KEY (${pk.map(([n]) => n).join(', ')})) WITHOUT ROWID`);
  }

  get clock(): number { return (this.db.query("SELECT v FROM meta WHERE k = 'clock'").get() as { v: number }).v; }

  private where(t: string) { return this.tables.get(t)!.pk.map(([n]) => `${n} = ?`).join(' AND '); }
  private vals(t: string, pk: Pk) { return this.tables.get(t)!.pk.map(([n]) => pk[n]!); }
  pkString(t: string, pk: Pk) { return stable(Object.fromEntries(this.tables.get(t)!.pk.map(([n]) => [n, pk[n]]))); }

  raw(t: string, pk: Pk): { data: string; rev: number } | undefined {
    const r = this.db.query(`SELECT data, _rev FROM ${t} WHERE ${this.where(t)}`).get(...this.vals(t, pk)) as { data: string; _rev: number } | null;
    return r ? { data: r.data, rev: r._rev } : undefined;
  }

  /** Rows of a table filtered by a SQL predicate over pk columns. */
  scan<T = any>(t: string, where = '1', params: PkVal[] = []): Array<Pk & { data: T }> {
    const cols = this.tables.get(t)!.pk.map(([n]) => n).join(', ');
    return (this.db.query(`SELECT ${cols}, data FROM ${t} WHERE ${where}`).all(...params) as Array<Record<string, PkVal>>)
      .map((r) => ({ ...r, data: JSON.parse(r.data as string) })) as Array<Pk & { data: T }>;
  }

  write(meta: WriteMeta, fn: (tx: Tx) => void): WriteResult {
    const db = this.db;
    db.run('BEGIN IMMEDIATE');
    try {
      const rev = this.clock + 1;
      db.run("UPDATE meta SET v = ? WHERE k = 'clock'", [rev]);
      const tx = new Tx(this, rev);
      fn(tx);
      const stale: string[] = [];
      for (const [key, oldRev] of tx.oldRevs) if (oldRev > meta.readClock) stale.push(key);
      for (const [key, { t, pk }] of tx.deps) {
        const r = tx.oldRevs.has(key) ? tx.oldRevs.get(key)! : (this.raw(t, pk)?.rev ?? 0);
        if (r > meta.readClock) stale.push(key);
      }
      if (stale.length) throw new Conflict([...new Set(stale)]);
      const ins = db.query('INSERT INTO change_log (tx, actor, via, tbl, pk, before, after) VALUES (?, ?, ?, ?, ?, ?, ?)');
      let logBytes = 0;
      const entries = [...tx.log.values()].filter((e) => e.before !== e.after);
      for (const e of entries) {
        ins.run(rev, meta.actor, meta.via ?? null, e.t, e.pk, e.before, e.after);
        logBytes += e.pk.length + (e.before?.length ?? 0) + (e.after?.length ?? 0);
      }
      db.run('COMMIT');
      return { tx: rev, rows: entries.length, logBytes };
    } catch (e) {
      db.run('ROLLBACK');
      throw e;
    }
  }

  /** Generic undo: write the logged before-images back, only if every row still equals its after-image. */
  undo(txId: number, actor: string, guard?: (entries: LogEntry[]) => Array<{ tbl: string; pk: string }>):
    { ok: true; result: WriteResult } | { ok: false; conflicts: Array<{ tbl: string; pk: string }> } {
    const entries = this.db.query('SELECT tbl, pk, before, after FROM change_log WHERE tx = ? ORDER BY id').all(txId) as LogEntry[];
    const conflicts = entries.filter((e) => (this.raw(e.tbl, JSON.parse(e.pk))?.data ?? null) !== e.after).map(({ tbl, pk }) => ({ tbl, pk }));
    if (guard) conflicts.push(...guard(entries));
    if (conflicts.length) return { ok: false, conflicts };
    const result = this.write({ actor, via: `undo:${txId}`, readClock: this.clock }, (tx) => {
      for (const e of entries.reverse()) {
        const pk = JSON.parse(e.pk);
        if (e.before === null) tx.del(e.tbl, pk);
        else tx.put(e.tbl, pk, JSON.parse(e.before));
      }
    });
    return { ok: true, result };
  }

  lastWriter(t: string, pk: Pk) {
    return this.db.query('SELECT tx, actor, via FROM change_log WHERE tbl = ? AND pk = ? ORDER BY id DESC LIMIT 1').get(t, this.pkString(t, pk)) as
      { tx: number; actor: string; via: string | null } | null;
  }
}

export class Tx {
  oldRevs = new Map<string, number>();
  deps = new Map<string, { t: string; pk: Pk }>();
  /** One entry per row per transaction: first before-image, last after-image. */
  log = new Map<string, { t: string; pk: string; before: string | null; after: string | null }>();
  constructor(private s: Store, private rev: number) {}

  get<T = any>(t: string, pk: Pk): T | undefined { const r = this.s.raw(t, pk); return r ? JSON.parse(r.data) : undefined; }
  scan<T = any>(t: string, where?: string, params?: PkVal[]) { return this.s.scan<T>(t, where, params); }
  dep(t: string, pk: Pk) { this.deps.set(`${t}:${this.s.pkString(t, pk)}`, { t, pk }); }

  put(t: string, pk: Pk, data: unknown) { this.set(t, pk, stable(data)); }
  del(t: string, pk: Pk) { this.set(t, pk, null); }

  private set(t: string, pk: Pk, after: string | null) {
    const def = (this.s as any).tables.get(t) as TableDef;
    const before = this.s.raw(t, pk);
    if ((before?.data ?? null) === after) return;
    const vals = def.pk.map(([n]) => pk[n]!);
    if (after === null) this.s.db.query(`DELETE FROM ${t} WHERE ${def.pk.map(([n]) => `${n} = ?`).join(' AND ')}`).run(...vals);
    else this.s.db.query(`INSERT OR REPLACE INTO ${t} (${def.pk.map(([n]) => n).join(', ')}, data, _rev) VALUES (${def.pk.map(() => '?').join(', ')}, ?, ?)`).run(...vals, after, this.rev);
    if (!def.tracked) return;
    const pkStr = this.s.pkString(t, pk);
    const key = `${t}:${pkStr}`;
    if (!this.oldRevs.has(key)) this.oldRevs.set(key, before?.rev ?? 0);
    const e = this.log.get(key);
    if (e) e.after = after;
    else this.log.set(key, { t, pk: pkStr, before: before?.data ?? null, after });
  }
}
