import { type LinkVisitor, mintVisitor } from '../core/visitor'
import type { AinaDb } from '../store/aina-db'

/**
 * The secret of a view link → whoever has it. Asked for every request and remembered by nothing, so a link
 * that was closed is gone on the next one. Whether it still opens anything is the gate's to say.
 */
export function visitorOf(aina: AinaDb, secret: string): LinkVisitor | null {
  const link = aina.viewLinks.bySecret(secret)
  return link && mintVisitor<LinkVisitor>({ kind: 'link', project: link.project, linkId: link.id })
}
