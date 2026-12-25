/** Which view of which database goes into the doc: one press. */
import { Button, Dialog, Input, Loading } from '@aina/ui'
import './picker.css'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../../api/client'
import type { ProjectId } from '../../../domain'
import { useWorkspace } from '../../../state/workspace'
import { text } from '../../../text'
import { useTryAgain } from '../../hooks'
import { NodeIcon } from '../../icons'
import type { PickerProps } from '../doc/embeds'
import { choicesOf, searched, viewCount } from './choices'
import type { NamedTable } from './embedded'
import { viewIcons } from './viewIcons'

const t = text.doc.embed.database
/** From this many views on, finding one by eye takes longer than typing some of its name. */
const MANY = 10

/**
 * The window opens before there is anything in it to focus. The search box, or the first view where there is
 * none; a touch screen gets the view, which does not bring the keyboard up over the list.
 */
function focusFirst(list: HTMLElement | null) {
  const touch = window.matchMedia('(pointer: coarse)').matches
  const first = (touch ? null : list?.querySelector('input')) ?? list?.querySelector('button')
  first?.focus({ preventScroll: true })
}

type Read = readonly (NamedTable & { readonly nodeId: string })[] | 'loading' | 'failed'

function useProjectTables(projectId: ProjectId) {
  const [read, setRead] = useState<Read>('loading')
  const ask = useCallback(
    () =>
      api.call('database.table_names', { projectId }).then(
        ({ tables }) => setRead(tables),
        () => setRead('failed'),
      ),
    [projectId],
  )
  useEffect(() => void ask(), [ask])
  useTryAgain(read === 'failed', ask)
  const again = () => {
    setRead('loading')
    void ask()
  }
  return { read, again }
}

export function DatabasePicker({ projectId, onClose, onChoose }: PickerProps) {
  const { read, again } = useProjectTables(projectId)
  const tree = useWorkspace((s) => s.trees[projectId])
  const [query, setQuery] = useState('')
  const all = typeof read === 'string' || tree?.status !== 'ready' ? null : choicesOf(tree.nodes, read)
  const found = all && typeof read !== 'string' ? searched(all, read, query) : []
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t.insert}>
      {read === 'failed' ? (
        <p className="db-picker-says">
          {text.database.loadFailed}{' '}
          <Button small onClick={again}>
            {text.database.retry}
          </Button>
        </p>
      ) : !all ? (
        <Loading of="list" count={4}>
          {text.main.loading}
        </Loading>
      ) : all.length === 0 ? (
        <p className="db-picker-says">{t.none}</p>
      ) : (
        <div ref={focusFirst}>
          {viewCount(all) > MANY ? (
            <Input
              type="search"
              className="db-picker-search"
              value={query}
              aria-label={t.search}
              placeholder={t.search}
              autoComplete="off"
              onChange={(e) => setQuery(e.currentTarget.value)}
            />
          ) : null}
          {found.length === 0 ? <p className="db-picker-says">{t.noMatch}</p> : null}
          <ul className="db-picker">
            {found.map(({ node, tables }) => (
              <li key={node.id}>
                <h3 className="db-picker-database">
                  <NodeIcon kind="database" icon={node.icon} size={18} />
                  <span>{node.title}</span>
                </h3>
                {tables.map((table) => (
                  <div key={table.id}>
                    {table.name === null ? null : <h4 className="db-picker-table">{table.name}</h4>}
                    <ul>
                      {table.views.map((v) => (
                        <li key={v.id}>
                          <button
                            type="button"
                            className="db-picker-view"
                            aria-label={text.joins.list([node.title, table.name, v.name].filter((s) => s !== null))}
                            onClick={() => {
                              onChoose(node.id, v.id)
                              onClose()
                            }}
                          >
                            {viewIcons[v.type]}
                            <span>{v.name}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Dialog>
  )
}
