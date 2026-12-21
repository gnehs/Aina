import { describe, expect, test } from "bun:test";
import { editor, stripIds } from "../src/editor";
import { fromMarkdown, toMarkdown } from "../src/markdown";
import { markdownCases, nestingCases, normalizations } from "../src/cases";

async function ainaRoundTrip(md0: string) {
  const b1 = await fromMarkdown(md0);
  const { markdown: md1 } = await toMarkdown(b1);
  const b2 = await fromMarkdown(md1);
  const { markdown: md2 } = await toMarkdown(b2);
  return { b1, md1, b2, md2 };
}

const firstText = (b: any) => b.content?.[0]?.text;

describe("Markdown -> blocks -> Markdown -> blocks through the Aina serializer", () => {
  for (const [name, md0] of Object.entries(markdownCases)) {
    test(`${name} reaches a fixed point after one pass`, async () => {
      const { b1, b2, md1, md2 } = await ainaRoundTrip(md0);
      expect(stripIds(b2)).toEqual(stripIds(b1));
      expect(md2).toBe(md1);
      expect(md1).toBe(normalizations[name] ?? md0);
    });
  }
});

describe("what the first parse keeps", () => {
  test("checkbox state and nesting", async () => {
    const [done, todo] = await fromMarkdown(markdownCases.checklist!);
    expect((done!.props as any).checked).toBe(true);
    expect((todo!.props as any).checked).toBe(false);
    expect((todo!.children[0]!.props as any).checked).toBe(true);
  });
  test("code language", async () => {
    const [code] = await fromMarkdown(markdownCases.codeWithLang!);
    expect((code!.props as any).language).toBe("ts");
    expect(firstText(code)).toBe("const a: number = 1;\n\nconsole.log(a);");
  });
  test("ordered list start number", async () => {
    const [first] = await fromMarkdown(markdownCases.orderedStart!);
    expect((first!.props as any).start).toBe(3);
  });
  test("hard break inside a paragraph", async () => {
    const [p] = await fromMarkdown(markdownCases.hardBreak!);
    expect(firstText(p)).toBe("第一行\n第二行");
  });
  test("bold that ends in CJK punctuation followed by CJK text", async () => {
    const [p] = await fromMarkdown(markdownCases.cjkBoldPunct!);
    expect(p!.content).toEqual([
      { type: "text", text: "這是", styles: {} },
      { type: "text", text: "「引號」", styles: { bold: true } },
      { type: "text", text: "後面", styles: {} },
    ]);
  });
  test("LOSS: table column alignment is dropped", async () => {
    const [t] = await fromMarkdown(markdownCases.tableAligned!);
    const aligns = (t as any).content.rows[1].cells.map((c: any) => c.props.textAlignment);
    expect(aligns).toEqual(["left", "left", "left"]);
  });
  test("LOSS: image title is dropped (caption stays empty)", async () => {
    const [img] = await fromMarkdown(markdownCases.imageWithTitle!);
    expect((img!.props as any).caption).toBe("");
  });
  test("LOSS: a multi-paragraph quote becomes one quote block with a line break", async () => {
    const blocks = await fromMarkdown(markdownCases.quoteMultiPara!);
    expect(blocks.length).toBe(1);
    expect(firstText(blocks[0])).toBe("第一段\n第二段");
  });
  test("LOSS: a list inside a quote becomes plain quote text", async () => {
    const [q] = await fromMarkdown(nestingCases.quoteWithList!);
    expect(q!.type).toBe("quote");
    expect(firstText(q)).toBe("引言裡的清單");
  });
  test("LOSS: HTML entities are not decoded", async () => {
    const [p] = await fromMarkdown(nestingCases.entities!);
    expect(firstText(p)).toBe("AT&amp;T &lt;tag&gt;");
  });
});

describe("list items with non-list children", () => {
  for (const name of ["listItemWithParagraph", "listItemWithCode", "emptyTodo", "mixedLists"] as const) {
    test(`${name} is stable through the Aina serializer`, async () => {
      const { b1, b2, md1, md2 } = await ainaRoundTrip(nestingCases[name]!);
      expect(stripIds(b2)).toEqual(stripIds(b1));
      expect(md2).toBe(md1);
    });
  }
  test("BlockNote's own blocksToMarkdownLossy un-nests them and renumbers the list", async () => {
    const b1 = await editor.tryParseMarkdownToBlocks(nestingCases.listItemWithCode!);
    expect(b1.length).toBe(2);
    const md1 = await editor.blocksToMarkdownLossy(b1);
    expect(md1).toBe("1. 步驟\n\n```sh\nls\n```\n\n1. 下一步\n");
    expect((await editor.tryParseMarkdownToBlocks(md1)).length).toBe(3);
  });
  test("BlockNote's own exporter turns an empty todo into a bullet with literal [ ]", async () => {
    const b1 = await editor.tryParseMarkdownToBlocks(nestingCases.emptyTodo!);
    const b2 = await editor.tryParseMarkdownToBlocks(await editor.blocksToMarkdownLossy(b1));
    expect(b1[0]!.type).toBe("checkListItem");
    expect(b2[0]!.type).toBe("bulletListItem");
  });
});

test("block ids are regenerated on every Markdown parse", async () => {
  const [a] = await fromMarkdown("同一段\n");
  const [b] = await fromMarkdown("同一段\n");
  expect(a!.id).not.toBe(b!.id);
});
