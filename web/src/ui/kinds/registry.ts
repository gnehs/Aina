import { type ComponentType, type LazyExoticComponent, lazy } from 'react'
import { isNodeKind, type NodeKind } from '../../domain'

/**
 * One chunk per kind, loaded when a node of that kind opens. Heavy editors (the spreadsheet alone is
 * ~2.9 MB gzipped) must never land in the shell's own bundle: add them here, not as static imports.
 */
export const kindViews: Record<NodeKind, LazyExoticComponent<ComponentType>> = {
  doc: lazy(() => import('./doc')),
  sheet: lazy(() => import('./sheet')),
  database: lazy(() => import('./database')),
}

/**
 * How a kind sits in the main area: `page` reads top to bottom under a large title, `fill` takes
 * everything under the title bar, which then carries the name.
 */
export const kindLayouts: Record<NodeKind, 'page' | 'fill'> = {
  doc: 'page',
  sheet: 'fill',
  database: 'page',
}

export const fillsMain = (kind: string) => isNodeKind(kind) && kindLayouts[kind] === 'fill'
