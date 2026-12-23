import { api } from '../../../api/client'
import type { Output } from '../../../api/contract'
import type { NodeId, ProjectId } from '../../../domain'
import { inUse, type Place, placeOf } from './unsaved'

type Loaded = Output<'sheet.load'>

/** What was read this long before the sheet opens is still shown; the editor asks for newer at once. */
const FRESH_MS = 5000
let held: { readonly place: Place; readonly at: number; readonly loaded: Promise<Loaded | null> } | null = null

/** Reads a sheet that will most likely be opened next. Not one with an editor here: its edits may still be on their way. */
export function ahead(projectId: ProjectId, nodeId: NodeId) {
  const place = placeOf(nodeId)
  if (inUse(place) || (held?.place === place && Date.now() - held.at < FRESH_MS)) return
  held = { place, at: Date.now(), loaded: api.call('sheet.load', { projectId, nodeId }).catch(() => null) }
}

/** What was read ahead, once, or null when there is nothing or it is too old. */
export async function takeAhead(place: Place): Promise<Loaded | null> {
  const mine = held?.place === place ? held : null
  held = null
  return mine && Date.now() - mine.at < FRESH_MS ? mine.loaded : null
}
