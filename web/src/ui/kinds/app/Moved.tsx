import { text } from '../../../text'
import { shownAddress } from '../../format'
import { hostOf, movedFrom } from './connections-need'

const t = text.app.connect

/** An address, with its host as what is read first. `https://` goes without saying (format.ts). */
export function Address({ url }: { url: string }) {
  const host = hostOf(url)
  return (
    <code className="app-connection-address">
      {shownAddress(url).slice(0, -host.length)}
      <strong>{host}</strong>
    </code>
  )
}

/** Why what was given no longer counts. `again` says what to make sure of before giving it once more. */
export function Stale({
  id,
  url,
  wasFor,
  words,
}: {
  id: string
  url: string
  wasFor: string | null
  words: { changed: string; was: string; again: string; same: string }
}) {
  const was = movedFrom(wasFor, url)
  return (
    <div id={id}>
      {was ? (
        <div className="aina-notice app-moved" data-tone="warning">
          <p>{words.changed}</p>
          <dl>
            <dt>{words.was}</dt>
            <dd>
              <Address url={was} />
            </dd>
            <dt>{t.moved.now}</dt>
            <dd>
              <Address url={url} />
            </dd>
          </dl>
          <p>{words.again}</p>
        </div>
      ) : (
        <p>{words.same}</p>
      )}
    </div>
  )
}
