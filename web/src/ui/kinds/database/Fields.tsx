/** The list behind the toolbar's fields button: which columns are shown, and the one place their order is changed. */
import type { Column, ViewConfig } from '../../../../../server/src/kinds/database/model'
import { text } from '../../../text'
import type { ViewPatch } from './session'
import { Grip, sorts, useSorting } from './sorting'
import { TypeIcon } from './values'

export function Fields({
  columns,
  config,
  editable,
  onView,
  onMove,
}: {
  columns: readonly Column[]
  config: ViewConfig
  editable: boolean
  onView: (patch: ViewPatch) => void
  onMove: (column: string, after: string | null) => void
}) {
  // Another table's relations are not this one's to order: they come last, and nothing goes after them.
  const own = columns.filter((c) => !c.inverseOf)
  const sortable = editable && own.length > 1
  const [list, status] = useSorting(own, onMove)
  return (
    <>
      {status}
      <ul ref={list} className="db-fields db-sorted" data-scrolls="">
        {columns.map((c, i) => (
          <li key={c.id} {...(c.inverseOf ? {} : sorts(c.id))}>
            <label className="db-check-line">
              <input
                type="checkbox"
                checked={i === 0 || !config.hidden.includes(c.id)}
                disabled={i === 0}
                onChange={(e) =>
                  onView({
                    hidden: e.currentTarget.checked
                      ? config.hidden.filter((id) => id !== c.id)
                      : [...config.hidden, c.id],
                  })
                }
              />
              <TypeIcon type={c.type} />
              <span className="db-field-name">{c.name}</span>
            </label>
            {sortable && !c.inverseOf ? <Grip label={text.database.fields.moveOf(c.name)} /> : null}
          </li>
        ))}
      </ul>
    </>
  )
}
