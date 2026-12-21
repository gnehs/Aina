import { type ComponentType, type LazyExoticComponent, lazy } from 'react'
import type { NodeKind } from '../../domain'

/**
 * One chunk per kind, loaded when a node of that kind opens. Heavy editors (the spreadsheet alone is
 * ~2.9 MB gzipped) must never land in the shell's own bundle: add them here, not as static imports.
 */
export const kindViews: Record<NodeKind, LazyExoticComponent<ComponentType>> = {
  doc: lazy(() => import('./doc')),
  sheet: lazy(() => import('./sheet')),
  database: lazy(() => import('./database')),
}
