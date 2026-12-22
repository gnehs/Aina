/** The child process that runs BlockNote on Markdown and blocks other people wrote (isolate.ts). */
import { serve } from '../../isolate/serve'
import type { DocBlock } from './blocks'
import { fitBlocks, textBlocks } from './fit'
import { blockMarkdown, parseMarkdown, readLoosely } from './markdown'

const jobs = {
  /** The blocks, each with the Markdown it is stored with, or what is wrong with them. */
  parse(markdown: string) {
    const r = parseMarkdown(markdown)
    return r.ok
      ? { ok: true as const, blocks: r.blocks.map((block) => ({ block, md: blockMarkdown(block) })) }
      : { ok: false as const, issues: r.issues.slice(0, 20) }
  },
  render: (blocks: DocBlock[]) => blocks.map(blockMarkdown),
  /** A whole file's text: whatever it holds, some of it ends up as blocks (fit.ts). */
  adopt(input: {
    readonly body: string
    readonly format: 'markdown' | 'html' | 'text'
    readonly images: Readonly<Record<string, string>>
  }) {
    const loose = input.format === 'text' ? textBlocks(input.body) : readLoosely(input.body, input.format)
    const { blocks, unfit } = fitBlocks(loose, input.images)
    return { blocks: blocks.map((block) => ({ block, md: blockMarkdown(block) })), unfit }
  },
}
export type MarkdownJobs = typeof jobs

await serve(jobs)
