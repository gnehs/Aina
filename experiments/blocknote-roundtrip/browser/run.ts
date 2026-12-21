import { chromium } from "playwright";
import index from "./index.html";
import { editor as serverEditor } from "../src/editor";
import { markdownCases } from "../src/cases";

const server = Bun.serve({ port: 0, routes: { "/": index }, development: false });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(server.url.href);
await page.waitForFunction(() => (window as any).editor?.document);

const results: Record<string, unknown> = {};

const mismatches: string[] = [];
for (const [name, md] of Object.entries(markdownCases)) {
  const browserMd = await page.evaluate(async (md) => {
    const e = (window as any).plainEditor;
    return e.blocksToMarkdownLossy(await e.tryParseMarkdownToBlocks(md));
  }, md);
  const serverMd = await serverEditor.blocksToMarkdownLossy(await serverEditor.tryParseMarkdownToBlocks(md));
  if (browserMd !== serverMd) mismatches.push(name);
}
results.browserServerMarkdownMismatches = mismatches;

const blocks = () => page.evaluate(() => (window as any).editor.document.map((b: any) => [b.type, b.content?.map((c: any) => c.text).join("") ?? ""]));
const placeCaretInSecondBlock = async () => {
  await page.evaluate(() => {
    const e = (window as any).editor;
    e.replaceBlocks(e.document, [{ type: "paragraph", content: "前文" }, { type: "paragraph" }]);
    e.setTextCursorPosition(e.document[1], "end");
    e.focus();
  });
};

const cdp = await page.context().newCDPSession(page);

await placeCaretInSecondBlock();
await cdp.send("Input.imeSetComposition", { text: "ㄈㄢˋ", selectionStart: 3, selectionEnd: 3 });
await cdp.send("Input.imeSetComposition", { text: "飯", selectionStart: 1, selectionEnd: 1 });
await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
await cdp.send("Input.insertText", { text: "飯" });
await page.waitForTimeout(100);
results.imeCdpKeyCode229Enter = await blocks();

await placeCaretInSecondBlock();
await cdp.send("Input.imeSetComposition", { text: "めし", selectionStart: 2, selectionEnd: 2 });
const composingSeen = await page.evaluate(() => {
  const target = document.activeElement!;
  let seen: boolean | undefined;
  target.addEventListener("keydown", (e) => { seen = (e as KeyboardEvent).isComposing; }, { once: true, capture: true });
  target.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 229, isComposing: true, bubbles: true, cancelable: true }));
  return seen;
});
await cdp.send("Input.insertText", { text: "飯" });
await page.waitForTimeout(100);
results.imeSyntheticIsComposingEnter = { isComposingSeen: composingSeen, blocks: await blocks() };

await placeCaretInSecondBlock();
await page.keyboard.type("飯店");
await page.keyboard.press("Enter");
await page.waitForTimeout(100);
results.controlPlainEnterSplits = await blocks();

await placeCaretInSecondBlock();
await page.keyboard.type("/");
await page.waitForSelector(".bn-suggestion-menu-item");
results.slashMenuItems = await page.$$eval(".bn-suggestion-menu-item", (els) => els.map((el) => el.textContent?.trim()));
await page.keyboard.press("Escape");

await page.evaluate(() => {
  const e = (window as any).editor;
  e.replaceBlocks(e.document, [{ type: "paragraph", content: "選取這段文字" }]);
  e.setTextCursorPosition(e.document[0], "start");
  e.focus();
});
await page.keyboard.press("Shift+End");
await page.waitForSelector(".bn-formatting-toolbar");
results.formattingToolbarButtons = await page.$$eval(".bn-formatting-toolbar button, .bn-formatting-toolbar [role=button]", (els) =>
  els.map((el) => el.getAttribute("aria-label") || el.getAttribute("data-test") || el.textContent?.trim()).filter(Boolean));
await page.screenshot({ path: new URL("../results/formatting-toolbar.png", import.meta.url).pathname });

results.pageErrors = errors;
await Bun.write(new URL("../results/browser.json", import.meta.url), JSON.stringify(results, null, 2) + "\n");
console.log(JSON.stringify(results, null, 2));
await browser.close();
server.stop();
