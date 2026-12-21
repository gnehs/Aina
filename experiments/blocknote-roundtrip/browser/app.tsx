import "@blocknote/core/fonts/inter.css";
import "@blocknote/mantine/style.css";
import { BlockNoteView } from "@blocknote/mantine";
import { useCreateBlockNote } from "@blocknote/react";
import { BlockNoteEditor } from "@blocknote/core";
import { createRoot } from "react-dom/client";
import { ainaSchema } from "../src/schema";

const plain = BlockNoteEditor.create();
(window as any).plainEditor = plain;

function App() {
  const editor = useCreateBlockNote({ schema: ainaSchema, initialContent: [{ type: "paragraph", content: "前文" }, { type: "paragraph" }] });
  (window as any).editor = editor;
  return <BlockNoteView editor={editor} />;
}

createRoot(document.getElementById("root")!).render(<App />);
