import { type FeedReader, mintFeedReader } from '../core/visitor'
import type { AinaDb } from '../store/aina-db'

/**
 * The secret of a calendar subscription → whose reading it stands for. Asked for every request and
 * remembered by nothing, so one that was changed or turned off is gone on the next one. It gives no
 * Session: what may still be read with it is the gate's to say.
 */
export function feedReaderOf(aina: AinaDb, secret: string): FeedReader | null {
  const feed = aina.calendarFeeds.bySecret(secret)
  return feed && mintFeedReader({ feedId: feed.id, user: feed.user, project: feed.project })
}
