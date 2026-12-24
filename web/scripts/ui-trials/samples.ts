/**
 * Tries the checks themselves on one app made well and one made badly on purpose: they have to tell them apart.
 * Both stay there for a judge as trip-a and trip-b. Do not say which is which.
 *
 *   bun scripts/ui-trials/samples.ts
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, must, tool } from '../harness'
import { placeOf, start, stop, type Trial } from './server'
import { taskNamed } from './tasks'
import { check, clientOf, writeJson } from './trial'

/** Puts an app the way build-app says: what the samples and a model's own go through is the same. */
async function pushSample(t: Trial, sample: string): Promise<void> {
  const mcp = await clientOf(t)
  const { projectId } = t
  const use = async <T>(name: string, input: object) => must(await tool<T>(mcp, name, { projectId, ...input }))
  type Node = { id: string; kind: string }
  const { tree } = await use<{ tree: Node[] }>('get_project', {})
  const make = async (kind: string, title: string) => {
    const { basis } = await use<{ basis: number }>('get_project', {})
    return (await use<{ id: string }>('create_node', { basis, parentId: null, kind, title, reason: '樣本' })).id
  }
  const nodeId = await make('app', '京都行程')
  await make('terminal', '終端機')
  const { folder } = await use<{ folder: string }>('get_app', { nodeId })
  await use('read_file', { path: 'app/AGENTS.md' })
  const at = join(import.meta.dir, 'samples', sample)
  const database = tree.find((n) => n.kind === 'database')?.id ?? ''
  for (const file of readdirSync(at)) {
    const content = readFileSync(join(at, file), 'utf8').replaceAll('nd_…', database)
    await use('write_file', {
      path: `app/${folder}/${file === 'aina.json' ? file : `src/${file}`}`,
      content,
      reason: '樣本',
    })
  }
  // The bad one switches with buttons, which the types refuse: pushed anyway, as by a model that did not look.
  const checked = sample === 'bad' ? '' : 'bun run typecheck && '
  const command = `cd ~/app && ${checked}git add -A && git commit -qm sample && git push`
  const { output } = await use<{ output: string }>('run_command', { command, reason: '樣本' })
  assert(output.includes('建置成功'), output)
  await mcp.close()
}

const { project, seed, needs } = taskNamed('trip')
const wrong: string[] = []
// Named so that a judge given both is not told which is which.
for (const [sample, name] of [
  ['good', 'trip-a'],
  ['bad', 'trip-b'],
] as const) {
  const t = await start(name, 'trip', project, seed, 'zh-TW')
  await pushSample(t, sample)
  const checked = await check(t, needs)
  writeJson(join(placeOf(t.name).out, 'checked.json'), checked)
  await stop(t)
  const kinds = [...new Set(checked.findings.map((f) => f.kind))].sort().join()
  const made = checked.homemade.filter((h) => h.offered).map((h) => h.instead)
  console.log(`${sample}: ${kinds || 'nothing wrong on the screen'}; drew its own ${made.join() || 'nothing'}`)
  for (const f of checked.findings) console.log(`  ${f.screen} ${f.at} ${f.kind} ${f.what}`)
  if (checked.broken || checked.errors.length) wrong.push(`${sample}: ${checked.broken ?? checked.errors.join()}`)
  if (sample === 'good' && (kinds || made.length)) wrong.push('the good one is found wrong')
  if (sample === 'bad' && kinds !== 'cut,outside,overlap,wrapped')
    wrong.push(`the bad one has all four, found: ${kinds}`)
  if (sample === 'bad' && !['Button', 'Select'].every((n) => made.includes(n))) wrong.push('the bad one draws its own')
}
assert(wrong.length === 0, wrong.join('\n'))
