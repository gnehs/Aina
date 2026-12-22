import { text } from '../../text'

const t = text.imports

/** A block's Markdown as words: the marks that make headings, links and emphasis are not news here. */
const plain = (md: string) =>
  md
    .replace(/!\[[^\]]*\]\([^)]*\)/g, t.picture)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    // A table: its ruling line goes, and its bars become space between the cells.
    .replace(/^\|[\s:|-]+\|$\n?/gm, '')
    .replace(/^\|\s*|\s*\|$/gm, '')
    .replace(/\s*(?<!\\)\|\s*/g, '　')
    .replace(/^\s*$\n?/gm, '')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/\\([\\`*_{}[\]()#+\-.!|>])/g, '$1')

export function DocPreview({
  blocks,
  pictures,
  sample,
}: {
  blocks: number
  pictures: number
  sample: readonly { readonly type: string; readonly text: string }[]
}) {
  return (
    <section className="import-section">
      <h3>{t.docPreview}</h3>
      <p className="import-muted">{t.docSummary(blocks, pictures)}</p>
      {/** biome-ignore lint/a11y/noNoninteractiveTabindex: the keyboard has to be able to scroll the text */}
      <section className="import-doc" tabIndex={0} aria-label={t.docPreview}>
        {sample.map((b, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: blocks of a preview have no ids
          <p key={i} data-type={b.type}>
            {plain(b.text)}
          </p>
        ))}
      </section>
    </section>
  )
}
