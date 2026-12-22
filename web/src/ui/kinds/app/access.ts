/**
 * Who may open an APP, as the screen shows it. The server side is being made on feat/app-path; this file
 * is where it gets wired in, and until then there is nothing to show.
 */
import type { NodeKind } from '../../../domain'
import type { AppStore } from './store'

/** `developers`: me and the project's developers, which is where every APP starts. */
export type AccessLevel = 'developers' | 'members' | 'link'
export const accessLevels: readonly AccessLevel[] = ['developers', 'members', 'link']

/** Something of the project a visitor with the link could read. */
export type Exposed = {
  readonly kind: Extract<NodeKind, 'database' | 'doc' | 'sheet'> | 'file'
  readonly id: string
  readonly name: string
}

export type Access = {
  readonly level: AccessLevel
  /** The address for people without an account. Only while `level` is 'link', and only for who may see it. */
  readonly link: string | null
  /** What opening to anyone with the link shows, whether or not it is open now. */
  readonly exposes: readonly Exposed[]
}

export type AccessControl = {
  readonly access: Access
  /** Leaving 'link' closes the link. */
  set(level: AccessLevel): Promise<void>
  /** A new link; the old one stops working. */
  replaceLink(): Promise<void>
}

/** null: the server does not say yet. Wire `apps.get` and the actions that change it here. */
export function useAccess(_store: AppStore): AccessControl | null {
  return null
}
