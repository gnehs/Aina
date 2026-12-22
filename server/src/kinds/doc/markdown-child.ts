/** The child process that runs BlockNote on Markdown and blocks other people wrote (isolate.ts). */
import { serve } from '../../isolate/serve'
import type { DocBlock } from './blocks'
import { blockMarkdown, parseMarkdown } from './markdown'

const jobs = {
  /** The blocks, each with the Markdown it is stored with, or what is wrong with them. */
  parse(markdown: string) {
    const r = parseMarkdown(markdown)
    return r.ok
      ? { ok: true as const, blocks: r.blocks.map((block) => ({ block, md: blockMarkdown(block) })) }
      : { ok: false as const, issues: r.issues.slice(0, 20) }
  },
  render: (blocks: DocBlock[]) => blocks.map(blockMarkdown),
}
export type MarkdownJobs = typeof jobs

serve(jobs)
