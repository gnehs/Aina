/**
 * Server-side numbers for a long doc: building it, reading it as Markdown and as editor blocks, a
 * one-paragraph save, and search once doc content is indexed. Run: bun src/testing/doc-bench.ts
 */
import { cleanupTempDirs } from './tmp'
import { createWorld } from './world'

const BLOCKS = Number(process.env.BLOCKS ?? 2000)
const RUNS = 5

const w = createWorld()
const ann = w.user('小安')
const projectId = await w.createProject(ann)
const basis = async () => (await w.ok<{ basis: number }>(ann.session, 'projects.get', { projectId })).basis
const { id: nodeId } = await w.ok<{ id: string }>(ann.session, 'tree.create_node', {
  projectId,
  basis: await basis(),
  parentId: null,
  kind: 'doc',
  title: '長文件',
})

const words = ['京都', '嵐山', '伏見稻荷', '湯豆腐', '清水寺', '金閣寺', '錦市場', '鴨川', '祇園', '二條城']
const paragraph = (i: number) =>
  i % 50 === 0
    ? `## 第 ${i / 50 + 1} 章`
    : `第 ${i} 段：今天去${words[i % words.length]}，再走到${words[(i * 7) % words.length]}，晚上吃${words[(i * 3) % words.length]}附近的小店。`
const markdown = Array.from({ length: BLOCKS }, (_, i) => paragraph(i)).join('\n\n')

async function time<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const ms: number[] = []
  let out: T | undefined
  for (let i = 0; i < RUNS; i++) {
    const t = performance.now()
    out = await fn()
    ms.push(performance.now() - t)
  }
  ms.sort((a, b) => a - b)
  console.log(
    `${label}: median ${ms[Math.floor(RUNS / 2)]?.toFixed(1)} ms (min ${ms[0]?.toFixed(1)}, max ${ms.at(-1)?.toFixed(1)})`,
  )
  return out as T
}

let t = performance.now()
await w.ok(ann.session, 'doc.insert_blocks', { projectId, nodeId, basis: await basis(), afterBlockId: null, markdown })
console.log(`insert ${BLOCKS} blocks from Markdown in one write: ${(performance.now() - t).toFixed(0)} ms`)

const read = await time('doc.read (Markdown for agents)', () =>
  w.ok<{ markdown: string; blocks: { id: string }[] }>(ann.session, 'doc.read', { projectId, nodeId }),
)
console.log(`  ${read.blocks.length} blocks, ${read.markdown.length} characters of Markdown`)
const all = await time('doc.blocks (editor load)', () =>
  w.http(ann.session, 'doc.blocks', { projectId, nodeId }).then((r) => r.body),
)
console.log(
  `  response ${(all.length / 1024).toFixed(0)} KiB, ${(Bun.gzipSync(all).length / 1024).toFixed(0)} KiB gzipped`,
)
const since = await basis()
await time('doc.blocks since the current clock (idle poll)', () =>
  w.http(ann.session, 'doc.blocks', { projectId, nodeId, since }).then((r) => r.body),
)

const id = read.blocks[1000]?.id ?? ''
const content = JSON.stringify({
  id,
  type: 'paragraph',
  props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
  content: [{ type: 'text', text: '第 1000 段：改成去奈良看鹿。', styles: {} }],
  children: [],
})
const save = { projectId, nodeId, basis: await basis(), puts: [{ blockId: id, content }], deletes: [] }
console.log(`one-paragraph save body: ${JSON.stringify(save).length} bytes`)
t = performance.now()
await w.ok(ann.session, 'doc.put_blocks', save)
console.log(`one-paragraph save in a ${BLOCKS}-block doc: ${(performance.now() - t).toFixed(1)} ms`)

for (const query of ['嵐山', '湯豆腐 小店', '奈良']) {
  const hits = await time(`search "${query}"`, () =>
    w.ok<{ hits: unknown[] }>(ann.session, 'search.query', { query, limit: 20 }),
  )
  console.log(`  ${hits.hits.length} hits`)
}

w.close()
cleanupTempDirs()
