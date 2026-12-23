/**
 * Which system user each project is on Linux. The owner of its folder says so, and nothing else keeps it.
 * docker-entrypoint.sh refuses to start aina as one of these, but the folders may come from elsewhere: a
 * backup, another PUID, `--user` around the entrypoint. So nothing here takes a folder's word for it.
 */
/** From 40000 on are those of the backends of APPs (decision 28). */
export const [firstUser, lastUser] = [20_000, 39_999]
/** Two users no project gets, for trying the locks. */
export const [probeA, probeB] = [firstUser - 2, firstUser - 1]

export const isProjectUser = (uid: number) => uid >= firstUser && uid <= lastUser

/**
 * The project's own number while it is only theirs, else the next one never given out. Two projects with
 * one number, or a project with aina's, could read each other's files. null: there is none left.
 */
export function userFor(o: {
  readonly own: number | undefined
  /** Of the other projects' folders. */
  readonly others: readonly number[]
  /** aina's user and group, as the folder of all projects has them. */
  readonly aina: readonly number[]
  /** The last one given out, also to projects that are gone. */
  readonly last: number
}): number | null {
  if (o.own !== undefined && isProjectUser(o.own) && ![...o.others, ...o.aina].includes(o.own)) return o.own
  const given = [o.last, ...o.others, ...(o.own === undefined ? [] : [o.own])].filter(isProjectUser)
  let next = Math.max(firstUser - 1, ...given) + 1
  while (o.aina.includes(next)) next++
  return next <= lastUser ? next : null
}
