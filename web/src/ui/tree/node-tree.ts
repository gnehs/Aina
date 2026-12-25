import {
  createRovingFocus,
  createTreeReorder,
  css,
  definePrimitive,
  type TreeReorderDraft,
  type TreeReorderMessage,
  type TreeReorderRow,
  treeReorderMessage,
} from '@ui-sdk/core'

export const INDENT = 18

export type RowMoveDetails = { key: string; parent: string | null; index: number; rows: TreeReorderRow[] }

export type RowMeta = {
  label: string
  /** Whether it has children in the data, open or not. */
  branch: boolean
  expanded: boolean
  current: boolean
  /** Its place among its visible siblings, for aria-posinset. */
  position: number
  setSize: number
}

export type NodeTreeOptions = {
  rows?: TreeReorderRow[]
  meta?: (key: string) => RowMeta
  canPickUp?: (key: string) => boolean
  /** Asked once per drop. Return false to send the item back. */
  onMove?: (details: RowMoveDetails) => boolean
  /** Keys the app owns, run before reordering and focus movement. Return true when handled. */
  onRowKey?: (event: KeyboardEvent, key: string) => boolean
  onActivate?: (key: string, event?: Event) => void
  message?: (message: TreeReorderMessage) => string
}

type NodeTreeState = {
  rows: TreeReorderRow[]
  moving: TreeReorderDraft | null
  focused: string | null
}

const fallbackMeta: RowMeta = { label: '', branch: false, expanded: false, current: false, position: 1, setSize: 1 }

/**
 * The sidebar tree: ui-sdk's roving focus and tree reorder over flat rows in
 * reading order. Rows inside a closed branch stay in `rows` but render no
 * element, so drags and arrow keys skip them.
 */
export const nodeTree = definePrimitive({
  name: 'node-tree',
  options: {
    rows: 'value',
    meta: 'value',
    canPickUp: 'value',
    onMove: 'action',
    onRowKey: 'action',
    onActivate: 'callback',
    message: 'value',
  },
  state: (options: NodeTreeOptions): NodeTreeState => ({ rows: options.rows ?? [], moving: null, focused: null }),
  sync: (options) => (options.rows === undefined ? {} : { rows: options.rows }),
  api: (context) => {
    const reorder = createTreeReorder(context, {
      key: 'rows',
      draft: 'moving',
      indent: () => INDENT,
      preview: true,
      // A top-level row stays one: it lands between the others, never in one, and its subtree goes along.
      maxDepth: () => {
        const { rows, moving } = context.store.get()
        return rows.find((r) => r.key === moving?.key)?.depth === 0 ? 0 : Number.POSITIVE_INFINITY
      },
      createAutoScroll: { edge: 40, speed: 12 },
      set: (rows, details) =>
        context.options().onMove?.({ key: details.key, parent: details.parent, index: details.index, rows }) ?? false,
      disabled: (key) => !(context.options().canPickUp?.(key) ?? false),
      label: (key) => context.options().meta?.(key).label,
      message: (message) => context.options().message?.(message) ?? treeReorderMessage(message),
    })
    const roving = createRovingFocus(context, { slot: 'row', key: 'focused' })
    return {
      reorder,
      roving,
      meta: (key: string) => context.options().meta?.(key) ?? fallbackMeta,
      isMoving: () => (context.store.get().moving?.keys.length ?? 0) > 0,
      focus: (key: string) => roving.focus(key),
      opts: () => context.options(),
    }
  },
  slots: (slot) => ({
    root: slot<object, { rows: TreeReorderRow[]; moving: TreeReorderDraft | null }>({
      role: 'tree',
      keys: { none: "Each row's keydown handles them." },
      state: (state, { api }) => ({ rows: api.reorder.rows(state), moving: state.moving }),
      attrs: (state) => ({ 'data-moving': state.moving ? '' : undefined }),
    }),
    row: slot<{ value: string }, RowMeta & { moving: boolean; dragging: boolean; depth: number }>({
      props: { value: 'string' },
      role: 'treeitem',
      focus: 'roving',
      keys: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' ', 'F2', 'Delete'],
      state: (state, { key, api }) => ({
        ...api.meta(key),
        moving: api.reorder.moving(state, key),
        dragging: api.reorder.dragging(state, key),
        depth: api.reorder.rows(state).find((r) => r.key === key)?.depth ?? 0,
      }),
      attrs: (state, part) => {
        const { key, api } = part
        const meta = api.meta(key)
        const depth = api.reorder.rows(state).find((r) => r.key === key)?.depth ?? 0
        return {
          tabindex: api.roving.tabIndex(state, part),
          'aria-level': String(depth + 1),
          'aria-posinset': String(meta.position),
          'aria-setsize': String(meta.setSize),
          'aria-expanded': meta.branch ? String(meta.expanded) : undefined,
          'aria-current': meta.current ? 'page' : undefined,
          'data-current': meta.current ? '' : undefined,
          'data-expanded': meta.expanded ? '' : undefined,
          'data-moving': api.reorder.moving(state, key) ? '' : undefined,
          'data-dragging': api.reorder.dragging(state, key) ? '' : undefined,
          style: css({ '--depth': String(depth) }),
        }
      },
      press: ({ api, key }, event) => {
        if (api.isMoving()) return
        api.opts().onActivate?.(key, event)
      },
      on: {
        keydown: (event, { el, api, key }) => {
          const e = event as KeyboardEvent
          if (e.target !== el) return
          if (api.isMoving()) {
            api.reorder.keydown(e, key)
            return
          }
          if (api.opts().onRowKey?.(e, key)) {
            e.preventDefault()
            return
          }
          if (api.reorder.keydown(e, key)) return
          if (el) api.roving.keydown(e, el)
        },
        pointerdown: (event, { api, key }) => {
          const e = event as PointerEvent
          if (e.pointerType !== 'mouse' || e.button !== 0) return
          if ((e.target as HTMLElement).closest('[data-no-drag]')) return
          api.reorder.pointerdown(e, key)
        },
      },
      bind: (el, part) => {
        const cleanups = [part.api.roving.bind(el, part), part.api.reorder.bind(el, part.key)]
        return () => {
          for (const cleanup of cleanups) cleanup()
        }
      },
    }),
  }),
})
