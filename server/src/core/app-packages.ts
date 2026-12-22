import type { UsedPackage } from './apps'

export type PackageChanges = {
  readonly added: readonly UsedPackage[]
  readonly removed: readonly UsedPackage[]
  /** The same package in another version, up or down. */
  readonly changed: readonly {
    readonly name: string
    readonly from: string
    readonly to: string
    readonly bytes: number
  }[]
  /** How many are the same as before. */
  readonly same: number
}

/** What a version brings and drops against the one that is live. A package can be in one version twice, in two versions. */
export function packageChanges(before: readonly UsedPackage[], after: readonly UsedPackage[]): PackageChanges {
  const idOf = (p: UsedPackage) => `${p.name}@${p.version}`
  const [had, has] = [new Set(before.map(idOf)), new Set(after.map(idOf))]
  const gone = before.filter((p) => !has.has(idOf(p)))
  const come = after.filter((p) => !had.has(idOf(p)))
  const only = (list: readonly UsedPackage[], name: string) => list.filter((p) => p.name === name).length === 1
  const from = (p: UsedPackage) =>
    only(gone, p.name) && only(come, p.name) ? gone.find((g) => g.name === p.name) : undefined
  const changed = come.flatMap((p) => {
    const old = from(p)
    return old ? [{ name: p.name, from: old.version, to: p.version, bytes: p.bytes }] : []
  })
  const paired = new Set(changed.map((c) => c.name))
  return {
    added: come.filter((p) => !paired.has(p.name)),
    removed: gone.filter((p) => !paired.has(p.name)),
    changed,
    same: after.length - come.length,
  }
}
