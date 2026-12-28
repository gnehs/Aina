/** The window of one row, opened from the calendar: its table is read first. */
import '../kinds/database/database.css'
import '../../styles/files.css'
import { Button, Loading } from '@aina/ui'
import { SheetContent, SheetDialog } from '@aina/ui/sheet'
import { DialogBackdrop, DialogTitle } from '@ui-sdk/react/dialog'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { notify } from '../../state/feedback'
import { navigate } from '../../state/router'
import { workspace } from '../../state/workspace'
import { text } from '../../text'
import { RowDocs } from '../kinds/database/body'
import type { OpenEditor } from '../kinds/database/editing'
import { titleOf } from '../kinds/database/laid'
import type { TableLook } from '../kinds/database/look'
import { RowWindows, useCalledOffDeletes, useRowWork } from '../kinds/database/rows'
import { unsaved, useAccess, useFollow } from '../kinds/database/useFollow'
import { InProject } from '../kinds/database/values'
import type { Source } from './items'
import { sessionOf, touch } from './tables'

const t = text.calendar

/** A row to look at, by the date in `column`, or the day to add one on. */
export type What = { readonly rowId: string; readonly column: string } | { readonly day: string }

type Props = {
  source: Source
  what: What
  /** `rowId`: the row it showed, if it is still there to look for. */
  onClose: (rowId: string | null) => void
  /** Where the focus goes from here, asked once the window is gone. `rowId`: the row it showed, there or not. */
  backTo: (rowId: string | null) => HTMLElement | null
}

export function OpenItem(props: Props) {
  const { source, what, onClose, backTo } = props
  const session = sessionOf(source)
  useEffect(() => touch(source), [source])
  // The window goes by its project's tree too, which nothing may have read yet: to lead to the database, for one.
  useEffect(() => void workspace.ensureTree(source.projectId), [source.projectId])
  const access = useAccess(source.projectId, null)
  useFollow(session, source.projectId, { wanted: true, access, past: false })
  const [look, setLook] = useState<TableLook | null>(null)
  const viewId = source.views[0]?.id ?? null
  useEffect(() => {
    const made = session.look(viewId)
    setLook(made)
    return () => made.close()
  }, [session, viewId])
  const state = useSyncExternalStore(session.subscribe, session.snapshot)
  // What was being typed is handed to the table as the window goes, and shows above the calendar if it cannot be saved.
  const lost = access === 'gone' || state.phase === 'missing'
  useEffect(() => {
    if (!lost) return
    notify(text.database.gone, { type: 'warning' })
    onClose(null)
  }, [lost, onClose])
  /** It says so while it tries again by itself, which would take the button away under the person's hands. */
  const [failing, setFailing] = useState(false)
  if (state.phase !== 'loading' && failing !== (state.phase === 'failed')) setFailing(state.phase === 'failed')

  if (state.phase === 'ready' && look) return <Window {...props} look={look} editable={access === 'edit'} />
  return (
    <SheetDialog open onOpenChange={(open) => !open && onClose(null)}>
      <DialogBackdrop className="aina-backdrop" />
      <SheetContent
        className="aina-dialog"
        initialFocus="content"
        finalFocus={() => backTo('rowId' in what ? what.rowId : null)}
      >
        <DialogTitle className="aina-dialog-title">{source.title}</DialogTitle>
        {failing ? (
          <p role="alert">
            {t.openFailed}{' '}
            <Button
              small
              onClick={() => {
                setFailing(false)
                void session.load()
              }}
            >
              {t.retry}
            </Button>
          </p>
        ) : (
          <Loading of="list" count={4}>
            {t.opening}
          </Loading>
        )}
      </SheetContent>
    </SheetDialog>
  )
}

function Window({ source, what, editable, look, onClose, backTo }: Props & { look: TableLook; editable: boolean }) {
  const state = useSyncExternalStore(look.subscribe, look.snapshot)
  const { columns, config } = state
  const { session } = look
  const { projectId, nodeId, tableId, title } = source
  const editor = useRef<OpenEditor | null>(null)
  useEffect(() => {
    look.takeOpen = () => editor.current?.save() ?? true
    return () => {
      look.takeOpen = () => true
    }
  }, [look])
  const rowRef = useRef('rowId' in what ? what.rowId : null)
  const work = useRowWork({
    ...{ projectId, look, columns, config },
    initial: 'rowId' in what ? { rowId: what.rowId, field: null } : null,
    onClose: () => onClose(rowRef.current),
  })
  useCalledOffDeletes(state.clashes)

  // Made once, when the table is first there to make it in.
  const made = useRef(false)
  useEffect(() => {
    if (!('day' in what) || made.current) return
    made.current = true
    const date = columns.find((c) => c.id === source.views[0]?.dateColumn)
    const rowId = work.createDated(date, what.day, session.step('add'))
    rowRef.current = rowId
    work.openRow(rowId, columns[0]?.id)
  })

  const openedRow = work.opened?.rowId
  const row = openedRow === undefined ? null : session.row(openedRow)
  const gone = openedRow !== undefined && row === null
  /** What it was called while it was there. */
  const name = useRef('')
  if (row) name.current = titleOf(row, columns)
  // What was being typed has gone to the table by now: the editor hands it over as it goes away.
  // biome-ignore lint/correctness/useExhaustiveDependencies: said once, when it goes
  useEffect(() => {
    if (!gone) return
    notify(t.gone(name.current), { type: 'warning' })
    onClose(null)
  }, [gone])

  return (
    <InProject value={projectId}>
      <RowDocs projectId={projectId} nodeId={nodeId} at={null}>
        <RowWindows
          {...{ projectId, look, columns, editor, work, editable }}
          notice={unsaved(state) ? t.unsaved(title) : undefined}
          finalFocus={() => backTo(rowRef.current)}
          source={{ label: t.open(title), open: () => navigate({ name: 'node', projectId, nodeId, tableId }) }}
        />
      </RowDocs>
    </InProject>
  )
}
