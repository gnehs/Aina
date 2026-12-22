import { createMenuController } from '@ui-sdk/react/menu'

/**
 * One menu for every row. The payload is the row whose button opened it; without one, or when that row is
 * part of the selection, it acts on the selection.
 */
export const fileMenu = createMenuController<string>()
