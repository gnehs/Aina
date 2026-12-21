import {
  BlockNoteSchema,
  createBlockSpec,
  createHeadingBlockSpec,
  defaultBlockSpecs,
  defaultStyleSpecs,
} from "@blocknote/core";

export const EMBED_KINDS = ["sheet", "database", "dashboard", "app"] as const;
export type EmbedKind = (typeof EMBED_KINDS)[number];

const EMBED_URL = /^aina:\/\/(sheet|database|dashboard|app)\/([A-Za-z0-9_-]+)(?:\?view=([A-Za-z0-9_-]+))?$/;

export function parseEmbedUrl(url: string) {
  const m = EMBED_URL.exec(url);
  return m ? { kind: m[1] as EmbedKind, target: m[2]!, view: m[3] ?? "" } : undefined;
}

export function embedUrl(p: { kind: string; target: string; view: string }) {
  return `aina://${p.kind}/${p.target}${p.view ? `?view=${p.view}` : ""}`;
}

export const embedBlock = createBlockSpec(
  {
    type: "embed",
    propSchema: {
      kind: { default: "sheet", values: EMBED_KINDS },
      target: { default: "" },
      view: { default: "" },
      title: { default: "" },
    },
    content: "none",
  },
  {
    parse: (el) => {
      if (el.tagName !== "IMG") return undefined;
      const parsed = parseEmbedUrl(el.getAttribute("src") ?? "");
      return parsed && { ...parsed, title: el.getAttribute("alt") ?? "" };
    },
    runsBefore: ["image"],
    render: (block) => {
      const dom = document.createElement("div");
      dom.dataset.embed = block.props.kind;
      dom.textContent = `[${block.props.kind}] ${block.props.title}`;
      return { dom };
    },
    toExternalHTML: (block) => {
      const img = document.createElement("img");
      img.setAttribute("src", embedUrl(block.props));
      img.setAttribute("alt", block.props.title);
      return { dom: img };
    },
  },
);

const { toggleListItem, video, audio, file, heading, ...keptBlocks } = defaultBlockSpecs;
const { underline, textColor, backgroundColor, ...keptStyles } = defaultStyleSpecs;

export const ainaSchema = BlockNoteSchema.create({
  blockSpecs: {
    ...keptBlocks,
    heading: createHeadingBlockSpec({ allowToggleHeadings: false }),
    embed: embedBlock(),
  },
  styleSpecs: keptStyles,
});
