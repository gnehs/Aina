import { ServerBlockNoteEditor } from "@blocknote/server-util";
import { serverDocument } from "./dom";
import type { Block } from "@blocknote/core";
import { ainaSchema, parseEmbedUrl } from "./schema";

const SAFE_LINK = /^(?:https?:|mailto:|tel:|\/(?!\/)|#)/i;
const isAinaLink = (href: string) => SAFE_LINK.test(href) || parseEmbedUrl(href) !== undefined;

export const ainaEditor = ServerBlockNoteEditor.create(
  { schema: ainaSchema, links: { isValidLink: isAinaLink } },
  serverDocument,
);
export type AinaBlock = Block<typeof ainaSchema.blockSchema, typeof ainaSchema.inlineContentSchema, typeof ainaSchema.styleSchema>;

const LIST_TYPES = new Set(["bulletListItem", "numberedListItem", "checkListItem"]);
const isList = (b: AinaBlock) => LIST_TYPES.has(b.type);

export type Span = { id: string; start: number; end: number };

async function renderSelf(block: AinaBlock): Promise<string> {
  const md = await ainaEditor.blocksToMarkdownLossy([{ ...block, children: [] }] as any);
  const self = md.replace(/\n+$/, "");
  return block.type === "checkListItem" && /^\* \[[ x]\]$/.test(self) ? `${self} ` : self;
}

const indent = (text: string, width: number) =>
  text.split("\n").map((line) => (line ? " ".repeat(width) + line : line)).join("\n");

async function renderBlock(block: AinaBlock, number: number): Promise<string> {
  let self = await renderSelf(block);
  if (block.type === "numberedListItem") self = self.replace(/^\d+\. /, `${number}. `);
  if (!block.children.length) return self;
  const children = (await renderSiblings(block.children)).markdown;
  if (!isList(block)) return `${self}\n\n${children}`;
  const width = block.type === "numberedListItem" ? `${number}. `.length : 2;
  const gap = block.children.every(isList) ? "\n" : "\n\n";
  return `${self}${gap}${indent(children, width)}`;
}

function separator(prev: AinaBlock, next: AinaBlock) {
  const tight = isList(prev) && isList(next) && (prev.type === "numberedListItem") === (next.type === "numberedListItem");
  const loose = [prev, next].some((b) => b.children.some((c) => !isList(c)));
  return tight && !loose ? "\n" : "\n\n";
}

async function renderSiblings(blocks: AinaBlock[]) {
  let markdown = "";
  const spans: Span[] = [];
  let prev: AinaBlock | undefined;
  let number = 0;
  for (const block of blocks) {
    if (block.type === "numberedListItem") {
      number = (block.props as any).start ?? (prev?.type === "numberedListItem" ? number + 1 : 1);
    }
    const text = await renderBlock(block, number);
    if (!text) {
      spans.push({ id: block.id, start: markdown.length, end: markdown.length });
      continue;
    }
    if (prev) markdown += separator(prev, block);
    spans.push({ id: block.id, start: markdown.length, end: markdown.length + text.length });
    markdown += text;
    prev = block;
  }
  return { markdown, spans };
}

export async function toMarkdown(blocks: AinaBlock[]) {
  const { markdown, spans } = await renderSiblings(blocks);
  return { markdown: markdown ? markdown + "\n" : "", spans };
}

export const fromMarkdown = (md: string) => ainaEditor.tryParseMarkdownToBlocks(md) as Promise<AinaBlock[]>;
