import type { Face, Image } from '../../../../server/src/core/avatar'

type Account = Image & { readonly displayName: string } & ({ readonly id: string } | { readonly userId: string })

/** An account as an avatar takes it. */
export const faceOf = (a: Account): Face => ({ ...a, id: 'userId' in a ? a.userId : a.id, name: a.displayName })

/** The same for an agent listed by its `agentId`. */
export const agentFaceOf = ({ agentId: id, name, image }: Image & { agentId: string; name: string }): Face => ({
  id,
  name,
  ...(image && { image }),
})
