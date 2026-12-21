import { fromMarkdown, toMarkdown, type AinaBlock } from "./markdown";

type StoredBlock = { block: AinaBlock; version: number };

export type EditResult =
  | { ok: true; version: number; changes: { before: string; after: string; ids: string[] } }
  | { ok: false; reason: "not_found" | "ambiguous" | "stale" | "being_edited"; blockIds?: string[] };

const NON_MARKDOWN_PROPS: Record<string, unknown> = { textColor: "default", backgroundColor: "default", textAlignment: "left" };

const DEFAULT_CELL = { colspan: 1, rowspan: 1, backgroundColor: "default", textColor: "default", textAlignment: "left" };

function assertMarkdownTable(b: AinaBlock) {
  const table = b.content as any;
  if (table.headerCols || table.columnWidths.some((w: unknown) => w != null)) throw new Error(`block ${b.id}: header columns and column widths are not expressible in Markdown`);
  for (const row of table.rows) for (const cell of row.cells) {
    if (!Bun.deepEquals(cell.props, DEFAULT_CELL)) throw new Error(`block ${b.id}: merged, colored or aligned cells are not expressible in Markdown`);
  }
}

export function assertMarkdownExpressible(blocks: AinaBlock[]): void {
  for (const b of blocks) {
    for (const [prop, def] of Object.entries(NON_MARKDOWN_PROPS)) {
      if (prop in b.props && (b.props as any)[prop] !== def) throw new Error(`block ${b.id}: ${prop} is not expressible in Markdown`);
    }
    if (b.type === "image" && (b.props as any).previewWidth !== undefined) throw new Error(`block ${b.id}: image width is not expressible in Markdown`);
    if (b.type === "table") assertMarkdownTable(b);
    const listItem = b.type === "bulletListItem" || b.type === "numberedListItem" || b.type === "checkListItem";
    if (b.children.length && !listItem) throw new Error(`block ${b.id}: only list items may have children`);
    assertMarkdownExpressible(b.children);
  }
}

const blockMarkdown = async (b: AinaBlock) => (await toMarkdown([b])).markdown;

async function reuseIds(oldBlocks: AinaBlock[], newBlocks: AinaBlock[]): Promise<AinaBlock[]> {
  const oldMd = await Promise.all(oldBlocks.map(blockMarkdown));
  const newMd = await Promise.all(newBlocks.map(blockMarkdown));
  const free = new Set(oldBlocks.map((_, i) => i));
  const ids: (string | undefined)[] = newMd.map((md) => {
    const i = [...free].find((j) => oldMd[j] === md);
    if (i === undefined) return undefined;
    free.delete(i);
    return oldBlocks[i]!.id;
  });
  const leftovers = [...free].map((i) => oldBlocks[i]!.id);
  return newBlocks.map((b, i) => ({ ...b, id: ids[i] ?? leftovers.shift() ?? b.id }));
}

export class DocStore {
  version = 0;
  blocks: StoredBlock[] = [];
  beingEdited = new Set<string>();

  static async fromMarkdown(md: string) {
    const doc = new DocStore();
    doc.blocks = (await fromMarkdown(md)).map((block) => ({ block, version: 0 }));
    return doc;
  }

  async read() {
    const { markdown, spans } = await toMarkdown(this.blocks.map((s) => s.block));
    return { version: this.version, markdown, spans };
  }

  humanReplaceBlock(id: string, block: AinaBlock) {
    assertMarkdownExpressible([block]);
    const i = this.blocks.findIndex((s) => s.block.id === id);
    this.version++;
    this.blocks[i] = { block: { ...block, id }, version: this.version };
  }

  async agentReplace(baseVersion: number, oldText: string, newText: string): Promise<EditResult> {
    const { markdown, spans } = await this.read();
    const at = markdown.indexOf(oldText);
    if (at < 0) return { ok: false, reason: "not_found" };
    if (markdown.indexOf(oldText, at + 1) >= 0) return { ok: false, reason: "ambiguous" };
    const end = at + oldText.length;

    const touched = spans
      .map((span, index) => ({ span, index }))
      .filter(({ span }) => span.end > at && span.start < end || (span.start === span.end && span.start > at && span.start < end));
    const first = touched[0]!.index;
    const last = touched.at(-1)!.index;
    const touchedIds = touched.map(({ span }) => span.id);

    const editing = touchedIds.filter((id) => this.beingEdited.has(id));
    if (editing.length) return { ok: false, reason: "being_edited", blockIds: editing };
    const stale = touched.filter(({ index }) => this.blocks[index]!.version > baseVersion).map(({ span }) => span.id);
    if (stale.length) return { ok: false, reason: "stale", blockIds: stale };

    const regionStart = spans[first]!.start;
    const regionEnd = spans[last]!.end;
    const before = markdown.slice(regionStart, regionEnd);
    const after = markdown.slice(regionStart, at) + newText + markdown.slice(end, regionEnd);
    const parsed = await fromMarkdown(after);
    const replaced = await reuseIds(this.blocks.slice(first, last + 1).map((s) => s.block), parsed);
    assertMarkdownExpressible(replaced);

    this.version++;
    this.blocks.splice(first, last - first + 1, ...replaced.map((block) => ({ block, version: this.version })));
    return { ok: true, version: this.version, changes: { before, after, ids: replaced.map((b) => b.id) } };
  }
}
