import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import type { IWorkbookData } from '@univerjs/core';
import { createHeadlessUniver } from './headless';
import { bigSnapshot, tripSnapshot } from './fixtures';
import { capture, diff, normalize } from './oracle';
import { isCalcMutation, put2, type Captured, type SheetModel } from './common';
import { positionModel } from './model-position';
import { stableIdModel } from './model-stable-id';
import { Conflict, Store } from './store';

const OUT = new URL('../out/', import.meta.url).pathname;
const DB = `${OUT}db/`;
mkdirSync(DB, { recursive: true });
const RUNS = Number(process.env.RUNS ?? 5);
const MODELS: SheetModel[] = [positionModel, stableIdModel];
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const round = (x: number) => Math.round(x * 10) / 10;

type Op = { name: string; do: (wb: any) => void };
type Univerish = ReturnType<typeof createHeadlessUniver>;

function removeDb(path: string) { for (const s of ['', '-wal', '-shm']) if (existsSync(path + s)) rmSync(path + s); }

function buildBase(model: SheetModel, snap: IWorkbookData, tag: string) {
  const path = `${DB}${tag}-${model.name}.base.db`;
  removeDb(path);
  const s = new Store(path);
  model.define(s);
  const t0 = performance.now();
  s.write({ actor: 'import', readClock: 0 }, (tx) => model.importSnapshot(tx, snap));
  const importMs = performance.now() - t0;
  s.db.run('PRAGMA wal_checkpoint(TRUNCATE)');
  s.db.close();
  return { path, importMs };
}
function openCopy(model: SheetModel, base: string, i: number) {
  const path = base.replace('.base.db', `.run${i}.db`);
  removeDb(path);
  copyFileSync(base, path);
  const s = new Store(path, false);
  model.define(s);
  return s;
}

/** Run `fn` on a fresh headless Univer loaded with `snap`, returning its mutations and its own resulting snapshot. */
async function inUniver(snap: IWorkbookData, fn: (wb: any, u: Univerish) => void | Promise<void>) {
  const u = createHeadlessUniver();
  const wb = u.api.createWorkbook(structuredClone(snap) as never);
  const cap = capture(u.univer);
  const t0 = performance.now();
  await fn(wb, u);
  const cmdMs = performance.now() - t0;
  await u.api.getFormula().onCalculationResultApplied(60_000).catch(() => undefined);
  await cap.settle();
  cap.stop();
  const after = wb.save();
  u.univer.dispose();
  return { muts: cap.out, after, cmdMs };
}

function applyBatch(s: Store, model: SheetModel, muts: Captured[], actor: string, readClock = s.clock) {
  const user = muts.filter((m) => !isCalcMutation(m));
  const calc = muts.filter(isCalcMutation);
  const t0 = performance.now();
  const res = s.write({ actor, readClock }, (tx) => { for (const m of user) model.apply(tx, m); });
  const ms = performance.now() - t0;
  const t1 = performance.now();
  s.write({ actor: 'formula-engine', readClock: s.clock }, (tx) => { for (const m of calc) model.applyCalc(tx, m); });
  return { ...res, ms, calcMs: performance.now() - t1, calcCells: calc.reduce((n, m) => n + m.cells!.length, 0) };
}

const clearCalc = (s: Store) => s.db.run('DELETE FROM calc');
const exportSafe = (model: SheetModel, s: Store) => { try { return model.exportSnapshot(s); } catch (e) { return { error: String(e) } as any; } };
const compare = (want: IWorkbookData, model: SheetModel, s: Store, opts?: { formulaValues?: boolean }) => {
  const got = exportSafe(model, s);
  return got.error ? [got.error] : diff(normalize(want, opts), normalize(got, opts));
};

async function runOps(tag: string, S0: IWorkbookData, ops: Op[]) {
  const bases = Object.fromEntries(MODELS.map((m) => [m.name, buildBase(m, S0, tag)]));
  const results: any[] = [];
  for (const op of ops) {
    const { muts, after, cmdMs } = await inUniver(S0, (wb) => op.do(wb));
    const row: any = { dataset: tag, op: op.name, univerCmdMs: round(cmdMs), mutations: muts.map((m) => m.id).filter((id, i, a) => a.indexOf(id) === i) };
    for (const model of MODELS) row[model.name] = { ms: [] as number[] };
    for (let i = 0; i < RUNS; i++) {
      for (const model of i % 2 ? [...MODELS].reverse() : MODELS) {
        const s = openCopy(model, bases[model.name]!.path, i);
        const r = applyBatch(s, model, muts, '甲');
        const m = row[model.name];
        m.ms.push(round(r.ms));
        if (i === 0) {
          Object.assign(m, { rows: r.rows, logKB: round(r.logBytes / 1024), calcCells: r.calcCells, calcMs: round(r.calcMs) });
          m.diffs = compare(after, model, s);
          const t0 = performance.now();
          const u = s.undo(r.tx, '甲', model.undoGuard?.bind(model, s));
          m.undoMs = round(performance.now() - t0);
          m.undo = u.ok ? { ok: true, rows: u.result.rows } : { ok: false, conflicts: u.conflicts.length };
          clearCalc(s);
          m.undoDiffs = compare(S0, model, s, { formulaValues: false });
        }
        s.db.close();
      }
    }
    for (const model of MODELS) { const m = row[model.name]; m.msMedian = median(m.ms); m.msRange = [Math.min(...m.ms), Math.max(...m.ms)]; }
    results.push(row);
    console.log(tag, op.name, MODELS.map((m) => `${m.name}: rows=${row[m.name].rows} ms=${row[m.name].msMedian} diffs=${row[m.name].diffs.length} undo=${JSON.stringify(row[m.name].undo)} undoDiffs=${row[m.name].undoDiffs.length}`).join(' | '));
  }
  return { results, importMs: Object.fromEntries(Object.entries(bases).map(([k, v]) => [k, round(v.importMs)])) };
}

/** 6c and 6d: undo an insert after someone else edited a cell below it (or inside the new row). */
async function undoAfterOtherEdit(tag: string, S0: IWorkbookData, sheet: string, at: number, edit: { r: number; c: number }, expectFrom: { r: number; c: number } | null) {
  const out: any = {};
  const insert = await inUniver(S0, (wb) => wb.getSheetBySheetId(sheet).insertRowBefore(at));
  const other = await inUniver(insert.after, (wb) => wb.getSheetBySheetId(sheet).getRange(edit.r, edit.c).setValue('乙改的'));
  const want = expectFrom ? (await inUniver(S0, (wb) => wb.getSheetBySheetId(sheet).getRange(expectFrom.r, expectFrom.c).setValue('乙改的'))).after : S0;
  for (const model of MODELS) {
    const base = buildBase(model, S0, `${tag}-undo2`);
    const s = openCopy(model, base.path, 0);
    const ins = applyBatch(s, model, insert.muts, '甲');
    applyBatch(s, model, other.muts, '乙');
    const u = s.undo(ins.tx, '甲', model.undoGuard?.bind(model, s));
    clearCalc(s);
    out[model.name] = u.ok ? { undo: 'ok', rows: u.result.rows, diffs: compare(want, model, s, { formulaValues: false }) } : { undo: 'conflict', conflicts: u.conflicts.length, sample: u.conflicts.slice(0, 3) };
    s.db.close();
  }
  return out;
}

/** 7: conflicts. a) stale A1 write after an insert is rejected; b) different cells both land; c) insert after a concurrent edit below. */
async function conflicts(tag: string, S0: IWorkbookData, sheet: string, at: number, cellA: [number, number], cellB: [number, number]) {
  const insert = await inUniver(S0, (wb) => wb.getSheetBySheetId(sheet).insertRowBefore(at));
  const out: any = {};
  const direct = (s: Store, model: SheetModel, actor: string, readClock: number, [r, c]: [number, number], v: string) =>
    s.write({ actor, readClock }, (tx) => put2(tx, model.locate(tx, sheet, r, c), { v }));
  const attempt = (f: () => unknown) => { try { f(); return 'ok'; } catch (e) { if (e instanceof Conflict) return 'rejected'; throw e; } };
  for (const model of MODELS) {
    const base = buildBase(model, S0, `${tag}-conflict`);
    let s = openCopy(model, base.path, 0);
    let c0 = s.clock;
    applyBatch(s, model, insert.muts, '乙', c0);
    const a = attempt(() => direct(s, model, model.name, c0, cellA, '甲用舊位置'));
    s.db.close();
    s = openCopy(model, base.path, 1);
    c0 = s.clock;
    const b1 = attempt(() => direct(s, model, '甲', c0, cellA, '甲'));
    const b2 = attempt(() => direct(s, model, '乙', c0, cellB, '乙'));
    s.db.close();
    s = openCopy(model, base.path, 2);
    c0 = s.clock;
    attempt(() => direct(s, model, '乙', c0, [at + 5, cellB[1]], '乙在下方'));
    const c = attempt(() => applyBatch(s, model, insert.muts, '甲', c0));
    s.db.close();
    out[model.name] = { staleWriteAfterInsert: a, differentCells: [b1, b2], insertAfterConcurrentEditBelow: c };
  }
  return out;
}

/** 9: who last changed the cell, after a row was inserted above it. */
async function provenance(tag: string, S0: IWorkbookData, sheet: string, cell: [number, number], at: number) {
  const edit = await inUniver(S0, (wb) => wb.getSheetBySheetId(sheet).getRange(cell[0], cell[1]).setValue('甲改的'));
  const insert = await inUniver(edit.after, (wb) => wb.getSheetBySheetId(sheet).insertRowBefore(at));
  const out: any = {};
  for (const model of MODELS) {
    const base = buildBase(model, S0, `${tag}-prov`);
    const s = openCopy(model, base.path, 0);
    applyBatch(s, model, edit.muts, '甲');
    applyBatch(s, model, insert.muts, '乙');
    let key: Record<string, string | number> = {};
    s.write({ actor: 'probe', readClock: s.clock }, (tx) => { key = model.locate(tx, sheet, cell[0] + 1, cell[1]); });
    out[model.name] = s.lastWriter('cell', key)?.actor ?? null;
    s.db.close();
  }
  return out;
}

/** 8: the Agent path. Server builds a snapshot, loads headless Univer, edits one cell, recalculates, writes back. */
async function agentPath(tag: string, S0: IWorkbookData, sheet: string, r: number, c: number, v: number, dependent: [string, number, number]) {
  const out: any = {};
  for (const model of MODELS) {
    const base = buildBase(model, S0, `${tag}-agent`);
    const times: Record<string, number[]> = { export: [], createUniver: [], load: [], setValueAndRecalc: [], writeBack: [] };
    let detail: any;
    for (let i = 0; i < Math.min(RUNS, 3); i++) {
      const s = openCopy(model, base.path, i);
      const readClock = s.clock;
      let t = performance.now();
      const snap = model.exportSnapshot(s);
      times.export!.push(performance.now() - t);
      t = performance.now();
      const u = createHeadlessUniver();
      times.createUniver!.push(performance.now() - t);
      t = performance.now();
      const wb = u.api.createWorkbook(structuredClone(snap) as never);
      times.load!.push(performance.now() - t);
      const before = wb.getSheetBySheetId(dependent[0]).getRange(dependent[1], dependent[2]).getValue();
      const cap = capture(u.univer);
      t = performance.now();
      wb.getSheetBySheetId(sheet).getRange(r, c).setValue(v);
      await u.api.getFormula().onCalculationResultApplied(60_000);
      times.setValueAndRecalc!.push(performance.now() - t);
      await cap.settle(5_000);
      cap.stop();
      const afterVal = wb.getSheetBySheetId(dependent[0]).getRange(dependent[1], dependent[2]).getValue();
      const truth = wb.save();
      u.univer.dispose();
      t = performance.now();
      const res = applyBatch(s, model, cap.out, 'agent:owner', readClock);
      times.writeBack!.push(performance.now() - t);
      if (i === 0) detail = { rows: res.rows, calcCells: res.calcCells, dependentBefore: before, dependentAfter: afterVal, diffs: compare(truth, model, s) };
      s.db.close();
    }
    out[model.name] = { ...detail, ms: Object.fromEntries(Object.entries(times).map(([k, xs]) => [k, { median: round(median(xs)), range: [round(Math.min(...xs)), round(Math.max(...xs))] }])) };
  }
  return out;
}

const tripOps: Op[] = [
  { name: '1a 改一格的值 清單!F3', do: (wb) => wb.getSheetBySheetId('list').getRange('F3').setValue(20000) },
  { name: '1b 改一格的底色 行程!C10', do: (wb) => wb.getSheetBySheetId('plan').getRange('C10').setBackground('#FF0000') },
  { name: '2a 插入一列 行程 第10列前', do: (wb) => wb.getSheetBySheetId('plan').insertRowBefore(9) },
  { name: '2b 刪除一列 行程 第12列', do: (wb) => wb.getSheetBySheetId('plan').deleteRow(11) },
  { name: '2c 插入一欄 行程 F欄前', do: (wb) => wb.getSheetBySheetId('plan').insertColumnBefore(5) },
  { name: '2d 刪除一欄 行程 G欄', do: (wb) => wb.getSheetBySheetId('plan').deleteColumn(6) },
  { name: '3a 合併 B4:B8 上方插入(第4列前)', do: (wb) => wb.getSheetBySheetId('plan').insertRowBefore(3) },
  { name: '3b 合併 B4:B8 中間插入(第6列前)', do: (wb) => wb.getSheetBySheetId('plan').insertRowBefore(5) },
  { name: '3c 合併 B4:B8 下緣插入(第8列前)', do: (wb) => wb.getSheetBySheetId('plan').insertRowBefore(7) },
  { name: '3d 合併 B4:B8 正下方插入(第9列前)', do: (wb) => wb.getSheetBySheetId('plan').insertRowBefore(8) },
  { name: '4/5 插入一列 清單 第5列前(跨表參照、備註、下拉在下方)', do: (wb) => wb.getSheetBySheetId('list').insertRowBefore(4) },
];
const bigOps: Op[] = [
  { name: '1a 改一格的值 big!B2500', do: (wb) => wb.getSheetBySheetId('big').getRange('B2500').setValue(1) },
  { name: '1b 改一格的底色 big!C2500', do: (wb) => wb.getSheetBySheetId('big').getRange('C2500').setBackground('#FF0000') },
  { name: '2a 插入一列 第2500列前', do: (wb) => wb.getSheetBySheetId('big').insertRowBefore(2499) },
  { name: '2b 刪除一列 第2500列', do: (wb) => wb.getSheetBySheetId('big').deleteRow(2499) },
  { name: '2c 插入一欄 K欄前', do: (wb) => wb.getSheetBySheetId('big').insertColumnBefore(10) },
  { name: '2d 刪除一欄 K欄', do: (wb) => wb.getSheetBySheetId('big').deleteColumn(10) },
  { name: '3b 合併 U2500:V2504 中間插入', do: (wb) => wb.getSheetBySheetId('big').insertRowBefore(2501) },
  { name: '3c 合併 U2500:V2504 下緣插入', do: (wb) => wb.getSheetBySheetId('big').insertRowBefore(2503) },
];

const which = process.env.ONLY ?? 'trip,big';
const report: any = { runs: RUNS, bun: Bun.version, machine: { cpus: navigator.hardwareConcurrency } };
for (const tag of which.split(',')) {
  const t0 = performance.now();
  const S0 = tag === 'trip' ? await tripSnapshot() : await bigSnapshot();
  const fixtureMs = performance.now() - t0;
  const ops = await runOps(tag, S0, tag === 'trip' ? tripOps : bigOps);
  const [sheet, at, belowEmpty, belowFilled, inside] = tag === 'trip'
    ? ['plan', 9, { r: 15, c: 3 }, { r: 15, c: 0 }, { r: 9, c: 5 }] as const
    : ['big', 2499, { r: 2700, c: 21 }, { r: 2700, c: 4 }, { r: 2499, c: 4 }] as const;
  report[tag] = {
    fixtureMs: round(fixtureMs), cells: Object.values(S0.sheets).reduce((n, ws: any) => n + Object.values(ws.cellData ?? {}).reduce((m: number, row: any) => m + Object.keys(row).length, 0), 0),
    ...ops,
    undoInsertAfterEditBelowEmpty: await undoAfterOtherEdit(tag, S0, sheet, at, belowEmpty, { r: belowEmpty.r - 1, c: belowEmpty.c }),
    undoInsertAfterEditBelowFilled: await undoAfterOtherEdit(tag, S0, sheet, at, belowFilled, { r: belowFilled.r - 1, c: belowFilled.c }),
    undoInsertAfterEditInNewRow: await undoAfterOtherEdit(tag, S0, sheet, at, inside, null),
    conflicts: await conflicts(tag, S0, sheet, at, [at + 2, 2], [at + 3, 4]),
    provenance: await provenance(tag, S0, sheet, [at + 1, 3], at),
    agent: tag === 'trip'
      ? await agentPath(tag, S0, 'list', 2, 5, 20000, ['plan', 21, 2])
      : await agentPath(tag, S0, 'big', 2499, 1, 1, ['big', 2499, 19]),
  };
  console.log(tag, JSON.stringify({ undoEmpty: report[tag].undoInsertAfterEditBelowEmpty, undoFilled: report[tag].undoInsertAfterEditBelowFilled, undo3: report[tag].undoInsertAfterEditInNewRow, conflicts: report[tag].conflicts, provenance: report[tag].provenance, agent: report[tag].agent }, null, 1));
}
writeFileSync(`${OUT}report-${which.replace(',', '-')}.json`, JSON.stringify(report, null, 1));
rmSync(DB, { recursive: true, force: true });
process.exit(0);
