import { Database } from "bun:sqlite";

export type DbConfig = { pageSize: number; autoVacuum: "none" | "full" | "incremental" };
export type Intensity = "light" | "heavy";

export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HAN = Array.from({ length: 3000 }, (_, i) => String.fromCodePoint(0x4e00 + ((i * 7919) % 20000)));
const WORDS = "booking hotel tokyo kyoto osaka invoice receipt total tax note room breakfast cancel confirm deposit refund train flight taxi dinner lunch meeting budget plan draft final review".split(" ");

export class Text {
  constructor(private r: () => number) {}
  private zipf(n: number) {
    return Math.floor(n * Math.pow(this.r(), 3));
  }
  han(len: number) {
    let s = "";
    for (let i = 0; i < len; i++) {
      const x = this.r();
      if (x < 0.06) s += "，";
      else if (x < 0.08) s += "。";
      else if (x < 0.13) s += " " + WORDS[this.zipf(WORDS.length)] + " ";
      else if (x < 0.15) s += String(Math.floor(this.r() * 10000));
      else s += HAN[this.zipf(HAN.length)];
    }
    return s;
  }
  cellValue() {
    const x = this.r();
    if (x < 0.5) return String(Math.round(this.r() * 100000) / 100);
    if (x < 0.6) return `=SUM(A${1 + Math.floor(this.r() * 500)}:A${500 + Math.floor(this.r() * 500)})`;
    return this.han(2 + Math.floor(this.r() * 10));
  }
  style() {
    return this.r() < 0.8 ? null : JSON.stringify({ b: this.r() < 0.5, bg: ["#fff2cc", "#d9ead3", "#f4cccc"][Math.floor(this.r() * 3)] });
  }
}

const SCHEMA = `
CREATE TABLE _aina_nodes(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
CREATE TABLE _aina_cells(id INTEGER PRIMARY KEY, sheet_id INTEGER NOT NULL, r INTEGER NOT NULL, c INTEGER NOT NULL, value TEXT, style TEXT, version INTEGER NOT NULL DEFAULT 1, UNIQUE(sheet_id, r, c));
CREATE TABLE _aina_paragraphs(id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL, ord REAL NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
CREATE INDEX _aina_paragraphs_doc ON _aina_paragraphs(doc_id, ord);
CREATE VIRTUAL TABLE _aina_fts USING fts5(text, content='_aina_paragraphs', content_rowid='id', tokenize='trigram');
CREATE TRIGGER _aina_p_ai AFTER INSERT ON _aina_paragraphs BEGIN INSERT INTO _aina_fts(rowid, text) VALUES (new.id, new.text); END;
CREATE TRIGGER _aina_p_ad AFTER DELETE ON _aina_paragraphs BEGIN INSERT INTO _aina_fts(_aina_fts, rowid, text) VALUES ('delete', old.id, old.text); END;
CREATE TRIGGER _aina_p_au AFTER UPDATE ON _aina_paragraphs BEGIN INSERT INTO _aina_fts(_aina_fts, rowid, text) VALUES ('delete', old.id, old.text); INSERT INTO _aina_fts(rowid, text) VALUES (new.id, new.text); END;
CREATE TABLE _aina_pending_log(id INTEGER PRIMARY KEY, node_id INTEGER, payload TEXT);
CREATE TABLE bookings(id INTEGER PRIMARY KEY, guest TEXT, hotel TEXT, checkin TEXT, checkout TEXT, amount REAL, note TEXT);
CREATE INDEX bookings_checkin ON bookings(checkin);
CREATE TABLE expenses(id INTEGER PRIMARY KEY, day TEXT, category TEXT, amount REAL, memo TEXT);
CREATE TABLE contacts(id INTEGER PRIMARY KEY, name TEXT, email TEXT, phone TEXT, memo TEXT);
`;

export const USER_TABLES = ["_aina_nodes", "_aina_cells", "_aina_paragraphs", "_aina_pending_log", "bookings", "expenses", "contacts"];

export function openLive(path: string) {
  const db = new Database(path, { create: true });
  db.run("PRAGMA journal_mode=WAL");
  db.run("PRAGMA synchronous=NORMAL");
  return db;
}

export function buildProject(path: string, cfg: DbConfig, scale = 1, seed = 1) {
  const db = new Database(path, { create: true });
  db.run(`PRAGMA page_size=${cfg.pageSize}`);
  db.run(`PRAGMA auto_vacuum=${cfg.autoVacuum}`);
  db.run("PRAGMA journal_mode=WAL");
  db.run("PRAGMA synchronous=OFF");
  db.exec(SCHEMA);
  const r = rng(seed);
  const t = new Text(r);
  const SHEETS = 20, ROWS = Math.round(2500 * scale), COLS = 20;
  const DOCS = 300, PARAS = Math.round(130 * scale);
  db.transaction(() => {
    const node = db.prepare("INSERT INTO _aina_nodes(id, kind, name) VALUES (?, ?, ?)");
    for (let s = 1; s <= SHEETS; s++) node.run(s, "sheet", `工作表 ${s}`);
    for (let d = 1; d <= DOCS; d++) node.run(1000 + d, "doc", `文件 ${d}`);
    const cell = db.prepare("INSERT INTO _aina_cells(sheet_id, r, c, value, style) VALUES (?, ?, ?, ?, ?)");
    for (let s = 1; s <= SHEETS; s++) for (let row = 1; row <= ROWS; row++) for (let c = 1; c <= COLS; c++) cell.run(s, row, c, t.cellValue(), t.style());
    const para = db.prepare("INSERT INTO _aina_paragraphs(doc_id, ord, kind, text) VALUES (?, ?, ?, ?)");
    for (let d = 1; d <= DOCS; d++) for (let p = 0; p < PARAS; p++) para.run(1000 + d, p, r() < 0.1 ? "heading" : "paragraph", t.han(40 + Math.floor(r() * 160)));
    for (let i = 0; i < 150000 * scale; i++) insertBooking(db, t, r);
    const exp = db.prepare("INSERT INTO expenses(day, category, amount, memo) VALUES (?, ?, ?, ?)");
    for (let i = 0; i < 150000 * scale; i++) exp.run(day(r), ["餐飲", "交通", "住宿", "雜支"][Math.floor(r() * 4)], Math.round(r() * 50000) / 10, t.han(5 + Math.floor(r() * 20)));
    const con = db.prepare("INSERT INTO contacts(name, email, phone, memo) VALUES (?, ?, ?, ?)");
    for (let i = 0; i < 30000 * scale; i++) con.run(t.han(3), `u${i}@example.com`, `09${Math.floor(r() * 1e8)}`, t.han(10));
  })();
  db.run("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
}

function day(r: () => number) {
  const d = new Date(Date.UTC(2026, 0, 1) + Math.floor(r() * 365) * 86400000);
  return d.toISOString().slice(0, 10);
}

let bookingStmt: { db: Database; s: ReturnType<Database["prepare"]> } | null = null;
function insertBooking(db: Database, t: Text, r: () => number) {
  if (!bookingStmt || bookingStmt.db !== db) bookingStmt = { db, s: db.prepare("INSERT INTO bookings(guest, hotel, checkin, checkout, amount, note) VALUES (?, ?, ?, ?, ?, ?)") };
  const ci = day(r);
  bookingStmt.s.run(t.han(3), t.han(6), ci, ci, Math.round(r() * 300000) / 10, t.han(10 + Math.floor(r() * 40)));
}

function logged(db: Database, nodeId: number, fn: () => void) {
  db.transaction(() => {
    fn();
    db.run("UPDATE _aina_nodes SET version = version + 1 WHERE id = ?", [nodeId]);
    db.run("INSERT INTO _aina_pending_log(node_id, payload) VALUES (?, ?)", [nodeId, "x".repeat(120)]);
  })();
  db.run("DELETE FROM _aina_pending_log");
}

function maxRow(db: Database, sheet: number) {
  return (db.query("SELECT max(r) m FROM _aina_cells WHERE sheet_id = ?").get(sheet) as { m: number }).m;
}

function lightBatch(db: Database, r: () => number, t: Text) {
  for (let i = 0; i < 40; i++) {
    const sheet = 1 + Math.floor(r() * 20);
    const row = 1 + Math.floor(r() * maxRow(db, sheet));
    const c = 1 + Math.floor(r() * 20);
    logged(db, sheet, () => db.run("UPDATE _aina_cells SET value = ?, style = coalesce(?, style), version = version + 1 WHERE sheet_id = ? AND r = ? AND c = ?", [t.cellValue(), t.style(), sheet, row, c]));
  }
  for (let i = 0; i < 2; i++) {
    const sheet = 1 + Math.floor(r() * 20);
    const row = maxRow(db, sheet) + 1;
    logged(db, sheet, () => {
      const s = db.prepare("INSERT INTO _aina_cells(sheet_id, r, c, value, style) VALUES (?, ?, ?, ?, ?)");
      for (let c = 1; c <= 20; c++) s.run(sheet, row, c, t.cellValue(), t.style());
    });
  }
  for (let i = 0; i < 5; i++) {
    const id = 1 + Math.floor(r() * 39000);
    logged(db, 1001, () => db.run("UPDATE _aina_paragraphs SET text = ?, version = version + 1 WHERE id = ?", [t.han(40 + Math.floor(r() * 160)), id]));
  }
  logged(db, 1001, () => db.run("INSERT INTO _aina_paragraphs(doc_id, ord, kind, text) VALUES (?, ?, 'paragraph', ?)", [1001 + Math.floor(r() * 300), r() * 130, t.han(100)]));
  for (let i = 0; i < 5; i++) logged(db, 1, () => insertBooking(db, t, r));
  logged(db, 1, () => db.run("UPDATE expenses SET amount = amount + 1 WHERE id = ?", [1 + Math.floor(r() * 150000)]));
}

function heavyBatch(db: Database, r: () => number, t: Text) {
  lightBatch(db, r, t);
  logged(db, 1, () => {
    for (let i = 0; i < 10000; i++) insertBooking(db, t, r);
  });
  const sheet = 1 + Math.floor(r() * 20);
  const c = 1 + Math.floor(r() * 20);
  logged(db, sheet, () => {
    const s = db.prepare("UPDATE _aina_cells SET value = ?, version = version + 1 WHERE sheet_id = ? AND r = ? AND c = ?");
    const n = maxRow(db, sheet);
    for (let row = 1; row <= n; row++) s.run(t.cellValue(), sheet, row, c);
  });
  logged(db, 1, () => {
    const lo = (db.query("SELECT min(id) m FROM bookings").get() as { m: number }).m;
    db.run("DELETE FROM bookings WHERE id < ?", [lo + 3000]);
  });
  const doc = 1001 + Math.floor(r() * 300);
  logged(db, doc, () => {
    const ids = db.query("SELECT id FROM _aina_paragraphs WHERE doc_id = ?").all(doc) as { id: number }[];
    const s = db.prepare("UPDATE _aina_paragraphs SET text = ?, version = version + 1 WHERE id = ?");
    for (const { id } of ids) s.run(t.han(40 + Math.floor(r() * 160)), id);
  });
}

export function applyBatch(db: Database, intensity: Intensity, seed: number) {
  const r = rng(seed);
  const t = new Text(r);
  (intensity === "light" ? lightBatch : heavyBatch)(db, r, t);
}

export function tableDigest(db: Database) {
  const out: Record<string, string> = {};
  for (const name of USER_TABLES) {
    const h = new Bun.CryptoHasher("sha256");
    let n = 0;
    for (const row of db.query(`SELECT * FROM "${name}" ORDER BY rowid`).iterate() as Iterable<Record<string, unknown>>) {
      h.update(JSON.stringify(Object.values(row)));
      n++;
    }
    out[name] = `${n}:${h.digest("hex").slice(0, 16)}`;
  }
  const fts = db.query("SELECT count(*) n FROM _aina_fts WHERE _aina_fts MATCH '旅館'").get() as { n: number };
  out["_aina_fts(match)"] = String(fts.n);
  return out;
}

export function integrityOk(db: Database) {
  const rows = db.query("PRAGMA integrity_check").all() as { integrity_check: string }[];
  const fts = (() => {
    try {
      db.run("INSERT INTO _aina_fts(_aina_fts, rank) VALUES ('integrity-check', 0)");
      return true;
    } catch {
      return false;
    }
  })();
  return rows.length === 1 && rows[0].integrity_check === "ok" && fts;
}
