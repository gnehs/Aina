import { DocStore } from "./src/docStore";
import { ainaEditor } from "./src/markdown";

const unit = "## 第 N 天\n\n早上去**伏見稻荷**，下午 [嵐山](https://example.com)。\n\n* [ ] 訂車票\n* [x] 訂飯店\n  * 京都站前\n\n```ts\nconst n = 1;\n```\n\n| 時間 | 地點 |\n| --- | --- |\n| 9:00 | 京都 |\n";
for (const days of [10, 100, 250]) {
  const md = Array.from({ length: days }, (_, i) => unit.replace("N", String(i + 1))).join("\n");
  let t = performance.now();
  const doc = await DocStore.fromMarkdown(md);
  const parseMs = performance.now() - t;
  t = performance.now();
  const read = await doc.read();
  const readMs = performance.now() - t;
  t = performance.now();
  await ainaEditor.blocksToMarkdownLossy(doc.blocks.map((s) => s.block) as any);
  const wholeMs = performance.now() - t;
  t = performance.now();
  const r = await doc.agentReplace(read.version, `## 第 ${days} 天`, `## 第 ${days} 天（最後一天）`);
  const editMs = performance.now() - t;
  console.log(`${doc.blocks.length} blocks, ${md.length} chars: parse ${parseMs.toFixed(0)}ms, read_doc ${readMs.toFixed(0)}ms (BlockNote whole-doc export ${wholeMs.toFixed(0)}ms), edit_doc ${editMs.toFixed(0)}ms ok=${r.ok}`);
}
