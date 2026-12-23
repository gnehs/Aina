import './parts.css'
import { text } from '../../text'

/**
 * Grey blocks where the content will stand, for a screen that has nothing to show yet. They come after 150 ms, so
 * what is quick never flashes. With content already there, keep it instead and turn a small ring in the title bar.
 */
export function Waiting({ of = 'rows', count = 3 }: { of?: 'rows' | 'text' | 'cards'; count?: number }) {
  return (
    <div className="waiting" data-of={of} role="status">
      <span className="visually-hidden">{text.main.loading}</span>
      {Array.from({ length: count }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: they are all alike and never move
        <span key={i} className="waiting-block" />
      ))}
    </div>
  )
}
