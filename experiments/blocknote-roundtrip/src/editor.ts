import { ServerBlockNoteEditor } from "@blocknote/server-util";
import { serverDocument } from "./dom";

export const editor = ServerBlockNoteEditor.create({}, serverDocument);

export function stripIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripIds);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).filter(([k]) => k !== "id").map(([k, v]) => [k, stripIds(v)]),
    );
  }
  return value;
}

export async function roundTrip(md0: string) {
  const b1 = await editor.tryParseMarkdownToBlocks(md0);
  const md1 = await editor.blocksToMarkdownLossy(b1);
  const b2 = await editor.tryParseMarkdownToBlocks(md1);
  const md2 = await editor.blocksToMarkdownLossy(b2);
  return { b1, md1, b2, md2 };
}
