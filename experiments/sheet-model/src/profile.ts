// Not reported: profiles where the apply time of a big insert goes, per model.
import { createHeadlessUniver } from './headless';
import { bigSnapshot } from './fixtures';
import { capture } from './oracle';
import { isCalcMutation } from './common';
import { positionModel } from './model-position';
import { stableIdModel } from './model-stable-id';
import { Store } from './store';
const S0 = await bigSnapshot();
const u = createHeadlessUniver();
const wb = u.api.createWorkbook(structuredClone(S0) as never);
const cap = capture(u.univer);
wb.getSheetBySheetId('big').insertRowBefore(2499);
await cap.settle();
const user = cap.out.filter((m) => !isCalcMutation(m));
console.log('mutations', user.map((m) => `${m.id}:${m.cells?.length ?? ''}`).join(' '));
for (const model of process.env.MODEL === 'id' ? [stableIdModel] : [positionModel]) {
  const s = new Store(`${process.env.TMPDIR ?? '/tmp'}/prof-${model.name}.db`);
  s.db.run('DELETE FROM change_log');
  model.define(s);
  s.write({ actor: 'import', readClock: 0 }, (tx) => model.importSnapshot(tx, S0));
  const t0 = performance.now();
  const r = s.write({ actor: 'a', readClock: s.clock }, (tx) => { for (const m of user) model.apply(tx, m); });
  console.log(model.name, r.rows, Math.round(performance.now() - t0), 'ms');
}
process.exit(0);
