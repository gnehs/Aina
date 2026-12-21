import { expect, test } from "bun:test";
import { stripIds } from "../src/editor";
import { fromMarkdown, toMarkdown } from "../src/markdown";

const doc = [
  "旅行計畫",
  "![預算表](aina://sheet/01JH8XQ2K7)",
  "![景點](aina://database/01JH8XR0AB?view=calendar)",
  "![花費圖](aina://dashboard/dash_42)",
  "![記帳 app](aina://app/ledger)",
  "![照片](https://example.com/a.png)",
  "[只是連結](aina://sheet/01JH8XQ2K7)",
  "![未知種類](aina://video/x)",
].join("\n\n") + "\n";

test("embed line round-trips unchanged and keeps every prop", async () => {
  const b1 = await fromMarkdown(doc);
  expect(b1.map((b) => b.type)).toEqual(["paragraph", "embed", "embed", "embed", "embed", "image", "paragraph", "image"]);
  expect(b1[2]!.props).toEqual({ kind: "database", target: "01JH8XR0AB", view: "calendar", title: "景點" });
  const { markdown } = await toMarkdown(b1);
  expect(markdown).toBe(doc);
  expect(stripIds(await fromMarkdown(markdown))).toEqual(stripIds(b1));
});

test("BlockNote's default link allowlist silently drops aina: links", async () => {
  const { editor } = await import("../src/editor");
  const [p] = await editor.tryParseMarkdownToBlocks("[只是連結](aina://sheet/01JH8XQ2K7)\n");
  expect(p!.content).toEqual([{ type: "text", text: "只是連結", styles: {} }]);
});
