import { describe, expect, test } from "bun:test";
import { editor, stripIds } from "../src/editor";
import { blockCases } from "../src/blockCases";
import { ainaSchema } from "../src/schema";
import { fromMarkdown, toMarkdown } from "../src/markdown";

async function blocksRoundTrip(input: unknown[]) {
  const b0 = editor._prosemirrorNodeToBlocks(editor._blocksToProsemirrorNode(input as any));
  const md = await editor.blocksToMarkdownLossy(b0 as any);
  const b1 = await editor.tryParseMarkdownToBlocks(md);
  return { b0: stripIds(b0), md, b1: stripIds(b1) };
}

const lost = [
  "textColor", "backgroundColorStyle", "blockTextColor", "blockBackground", "alignCenter", "alignRight",
  "underline", "toggleListItem", "toggleHeading", "paragraphWithChildren", "quoteWithChildren", "imageWidth", "file",
  "tableMerged", "tableCellColor", "tableHeaderCol", "tableColumnWidths", "textLeadingSpaces", "emptyParagraphBetween",
  "boldEndsWithSpace", "adjacentNumberedLists",
];
const kept = [
  "imageCaption", "video", "audio", "tableNoHeader", "tablePipeInCell", "tableBreakInCell", "textLooksLikeHeading",
  "textLooksLikeList", "textLooksLikeBullet", "textLooksLikeQuote", "textLooksLikeHtml", "textWithStars",
  "textDoubleSpaces", "codeContainsFence", "inlineCodeBacktick", "boldPunctBeforeCjk", "linkWithBold",
  "listItemHardBreak", "checkInBullet", "bulletInNumbered", "emoji",
];

test("every block case is classified", () => {
  expect([...lost, ...kept].sort()).toEqual(Object.keys(blockCases).sort());
});

describe("default BlockNote schema: blocks -> Markdown -> blocks", () => {
  for (const name of lost) {
    test(`LOSS ${name}`, async () => {
      const { b0, b1 } = await blocksRoundTrip(blockCases[name]!);
      expect(b1).not.toEqual(b0);
    });
  }
  for (const name of kept) {
    test(`kept ${name}`, async () => {
      const { b0, b1 } = await blocksRoundTrip(blockCases[name]!);
      expect(b1).toEqual(b0);
    });
  }
  test("caption, video and audio survive only as raw HTML inside the Markdown", async () => {
    for (const name of ["imageCaption", "video", "audio"]) {
      expect((await blocksRoundTrip(blockCases[name]!)).md).toStartWith("<");
    }
  });
});

describe("Aina schema", () => {
  test("drops the blocks and styles Markdown cannot express", () => {
    expect(Object.keys(ainaSchema.blockSpecs).sort()).toEqual([
      "bulletListItem", "checkListItem", "codeBlock", "divider", "embed", "heading", "image",
      "numberedListItem", "paragraph", "quote", "table",
    ]);
    expect(Object.keys(ainaSchema.styleSpecs).sort()).toEqual(["bold", "code", "italic", "strike"]);
  });
  test("pasted underline and color HTML arrives as plain text", async () => {
    const [p] = await fromMarkdown('<u>底線</u> <span style="color:red">紅</span>\n');
    expect(p!.content).toEqual([{ type: "text", text: "底線 紅", styles: {} }]);
  });
  test("an image caption round-trips (as <figure> HTML)", async () => {
    const md = '<figure><img alt="塔" src="https://e.com/t.png"><figcaption>夜景</figcaption></figure>\n';
    const [img] = await fromMarkdown(md);
    expect((img!.props as any).caption).toBe("夜景");
    expect((await toMarkdown([img!])).markdown).toBe(md);
  });
});
