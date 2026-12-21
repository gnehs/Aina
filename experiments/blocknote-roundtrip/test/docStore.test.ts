import { expect, test } from "bun:test";
import { DocStore } from "../src/docStore";
import { fromMarkdown } from "../src/markdown";

const source = "# 京都\n\n第一天去伏見稻荷。\n\n第二天去嵐山。\n\n* [ ] 訂 JR Pass\n* [x] 訂飯店\n";

test("agent replace touches only the matched paragraph and keeps every block id", async () => {
  const doc = await DocStore.fromMarkdown(source);
  const ids = doc.blocks.map((s) => s.block.id);
  const { version } = await doc.read();
  const r = await doc.agentReplace(version, "第二天去嵐山。", "第二天去嵐山，搭小火車。");
  expect(r).toMatchObject({ ok: true, changes: { before: "第二天去嵐山。", after: "第二天去嵐山，搭小火車。" } });
  expect(doc.blocks.map((s) => s.block.id)).toEqual(ids);
  expect((await doc.read()).markdown).toBe(source.replace("第二天去嵐山。", "第二天去嵐山，搭小火車。"));
});

test("inserting a paragraph keeps the id of the paragraph it was inserted next to", async () => {
  const doc = await DocStore.fromMarkdown(source);
  const secondDay = doc.blocks[2]!.block.id;
  await doc.agentReplace(0, "第二天去嵐山。", "午餐吃湯豆腐。\n\n第二天去嵐山。");
  expect(doc.blocks.length).toBe(6);
  expect(doc.blocks[3]!.block.id).toBe(secondDay);
});

test("a stale write to a paragraph the human changed is rejected", async () => {
  const doc = await DocStore.fromMarkdown(source);
  const agentRead = await doc.read();
  const target = doc.blocks[1]!.block;
  const [humanEdit] = await fromMarkdown("第一天去伏見稻荷和清水寺。");
  doc.humanReplaceBlock(target.id, humanEdit!);
  const r = await doc.agentReplace(agentRead.version, "第一天去伏見稻荷", "第一天去金閣寺");
  expect(r).toEqual({ ok: false, reason: "stale", blockIds: [target.id] });
  expect((await doc.read()).markdown).toContain("第一天去伏見稻荷和清水寺。");
});

test("a stale write to a different paragraph still goes through", async () => {
  const doc = await DocStore.fromMarkdown(source);
  const agentRead = await doc.read();
  const [humanEdit] = await fromMarkdown("第一天去伏見稻荷和清水寺。");
  doc.humanReplaceBlock(doc.blocks[1]!.block.id, humanEdit!);
  const r = await doc.agentReplace(agentRead.version, "第二天去嵐山。", "第二天去奈良。");
  expect(r.ok).toBe(true);
});

test("a write to the paragraph the human is typing in is rejected", async () => {
  const doc = await DocStore.fromMarkdown(source);
  const { version } = await doc.read();
  doc.beingEdited.add(doc.blocks[2]!.block.id);
  const r = await doc.agentReplace(version, "嵐山", "奈良");
  expect(r).toEqual({ ok: false, reason: "being_edited", blockIds: [doc.blocks[2]!.block.id] });
});

test("replace must match exactly once", async () => {
  const doc = await DocStore.fromMarkdown(source);
  expect(await doc.agentReplace(0, "天去", "x")).toEqual({ ok: false, reason: "ambiguous" });
  expect(await doc.agentReplace(0, "大阪", "x")).toEqual({ ok: false, reason: "not_found" });
});

test("a replacement that introduces a non-Markdown shape is refused by the schema, not stored", async () => {
  const doc = await DocStore.fromMarkdown(source);
  const r = await doc.agentReplace(0, "第二天去嵐山。", "<u>第二天</u>去嵐山。");
  expect(r.ok).toBe(true);
  expect((await doc.read()).markdown).toContain("\n\n第二天去嵐山。\n\n");
});

test("writes of shapes Markdown cannot express are refused", async () => {
  const { assertMarkdownExpressible } = await import("../src/docStore");
  const { ainaEditor } = await import("../src/markdown");
  const { blockCases } = await import("../src/blockCases");
  const toBlocks = (name: string) => ainaEditor._prosemirrorNodeToBlocks(ainaEditor._blocksToProsemirrorNode(blockCases[name] as any)) as any;
  for (const name of ["blockTextColor", "blockBackground", "alignCenter", "paragraphWithChildren", "quoteWithChildren", "imageWidth", "tableMerged", "tableCellColor", "tableHeaderCol", "tableColumnWidths"]) {
    expect(() => assertMarkdownExpressible(toBlocks(name)), name).toThrow();
  }
  for (const name of ["checkInBullet", "bulletInNumbered", "tableNoHeader", "imageCaption", "listItemHardBreak"]) {
    expect(() => assertMarkdownExpressible(toBlocks(name)), name).not.toThrow();
  }
});
