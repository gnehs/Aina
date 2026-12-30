import { AinaIcon } from '@aina/ui'
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuItemIcon,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
} from '@ui-sdk/react/menu'
import type { ReactNode } from 'react'
import {
  type Column,
  type ColumnType,
  canRequire,
  columnTypes,
  type SummaryKind,
  summariesOf,
  summaryKinds,
} from '../../../../../server/src/kinds/database/model'
import { text } from '../../../text'
import { TypeIcon } from './values'

const t = text.database

type MenuController = NonNullable<Parameters<typeof Menu>[0]['controller']>

export function Item({
  value,
  icon,
  children,
  destructive,
  disabled,
}: {
  value: string
  icon: ReactNode
  children: ReactNode
  destructive?: boolean
  disabled?: boolean
}) {
  return (
    <MenuItem value={value} className="aina-menu-item" destructive={destructive} disabled={disabled}>
      <MenuItemIcon className="aina-menu-icon">{icon}</MenuItemIcon>
      {children}
    </MenuItem>
  )
}

export type ColumnAction =
  'rename' | 'options' | 'require' | 'filter' | 'ascending' | 'descending' | 'hide' | 'delete' | `type:${ColumnType}`

/** What a column's header opens. Someone who may only look gets the parts that change nothing for others. */
export function ColumnMenu({
  controller,
  columns,
  editable,
  onAction,
}: {
  controller: MenuController
  columns: readonly Column[]
  editable: boolean
  onAction: (action: ColumnAction, column: Column) => void
}) {
  const m = t.columnMenu
  const current = () => columns.find((c) => c.id === (controller.getPayload() as string | undefined))
  return (
    <Menu
      presentation="auto"
      controller={controller}
      onAction={(value) => {
        const column = current()
        if (column) onAction(value as ColumnAction, column)
      }}
    >
      <MenuContent<string> className="aina-menu" align="start" sideOffset={2}>
        {({ payload }) => {
          const column = columns.find((c) => c.id === payload)
          if (!column) return null
          const i = columns.indexOf(column)
          const own = editable && !column.inverseOf
          const last = columns.findLastIndex((c) => !c.inverseOf)
          return (
            <>
              {column.inverseOf ? (
                <p className="aina-menu-label db-menu-note">{t.links.from(column.to?.label ?? '')}</p>
              ) : null}
              {own ? (
                <>
                  <Item value="rename" icon={<AinaIcon name="pen" />}>
                    {m.rename}
                  </Item>
                  <MenuSub>
                    <MenuSubTrigger className="aina-menu-item">
                      <MenuItemIcon className="aina-menu-icon">
                        <AinaIcon name="transfer-horizontal" />
                      </MenuItemIcon>
                      {m.retype}
                      <AinaIcon name="alt-arrow-right" className="menu-sub-chevron" />
                    </MenuSubTrigger>
                    <MenuSubContent className="aina-menu">
                      {columnTypes.map((type) => (
                        <MenuItem
                          key={type}
                          value={`type:${type}`}
                          className="aina-menu-item"
                          aria-current={type === column.type ? 'true' : undefined}
                        >
                          <MenuItemIcon className="aina-menu-icon">
                            <TypeIcon type={type} />
                          </MenuItemIcon>
                          {t.types[type]}
                          {type === column.type ? <AinaIcon name="check" className="menu-sub-chevron" /> : null}
                        </MenuItem>
                      ))}
                    </MenuSubContent>
                  </MenuSub>
                  {column.type === 'select' || column.type === 'multi' ? (
                    <Item value="options" icon={<AinaIcon name="tag" />}>
                      {m.options}
                    </Item>
                  ) : null}
                  {canRequire(column.type) ? (
                    <MenuCheckboxItem
                      value="require"
                      className="aina-menu-item"
                      checked={column.required ?? false}
                      onCheckedChange={() => onAction('require', column)}
                      closeOnSelect
                    >
                      <MenuItemIcon className="aina-menu-icon">
                        <AinaIcon name="asterisk" />
                      </MenuItemIcon>
                      {m.required}
                      <MenuItemIndicator className="menu-sub-chevron">
                        <AinaIcon name="check" />
                      </MenuItemIndicator>
                    </MenuCheckboxItem>
                  ) : null}
                  <MenuSeparator className="aina-menu-separator" />
                </>
              ) : null}
              <Item value="filter" icon={<AinaIcon name="filter" />}>
                {m.filter}
              </Item>
              <Item value="ascending" icon={<AinaIcon name="sort-from-top-to-bottom" />}>
                {m.ascending}
              </Item>
              <Item value="descending" icon={<AinaIcon name="sort-from-bottom-to-top" />}>
                {m.descending}
              </Item>
              <Item value="hide" icon={<AinaIcon name="eye-closed" />} disabled={i === 0}>
                {m.hide}
              </Item>
              {own ? (
                <>
                  <MenuSeparator className="aina-menu-separator" />
                  <Item
                    value="delete"
                    icon={<AinaIcon name="trash-bin-minimalistic" />}
                    destructive
                    disabled={last === 0}
                  >
                    {m.delete}
                  </Item>
                </>
              ) : null}
            </>
          )
        }}
      </MenuContent>
    </Menu>
  )
}

export type RowAction = 'open' | 'copy' | 'paste' | 'above' | 'below' | 'up' | 'down' | 'delete'

export function RowMenu({
  controller,
  sorted,
  onAction,
}: {
  controller: MenuController
  /** With a sort in place the rows' own order does not show, so moving one would seem to do nothing. */
  sorted: boolean
  onAction: (action: RowAction, rowId: string) => void
}) {
  return (
    <Menu
      presentation="auto"
      controller={controller}
      onAction={(value) => onAction(value as RowAction, String(controller.getPayload() ?? ''))}
    >
      <MenuContent className="aina-menu" align="start" sideOffset={2}>
        <Item value="open" icon={<AinaIcon name="square-arrow-right-up" />}>
          {t.row.open}
        </Item>
        <MenuSeparator className="aina-menu-separator" />
        <Item value="above" icon={<AinaIcon name="arrow-up-to-line" />}>
          {t.row.above}
        </Item>
        <Item value="below" icon={<AinaIcon name="arrow-down-to-line" />}>
          {t.row.below}
        </Item>
        <MenuSeparator className="aina-menu-separator" />
        <Item value="up" icon={<AinaIcon name="arrow-up" />} disabled={sorted}>
          {t.row.up}
        </Item>
        <Item value="down" icon={<AinaIcon name="arrow-down" />} disabled={sorted}>
          {t.row.down}
        </Item>
        {sorted ? <p className="aina-menu-label">{t.row.sorted}</p> : null}
        <MenuSeparator className="aina-menu-separator" />
        <Item value="copy" icon={<AinaIcon name="copy" />}>
          {t.row.copy}
        </Item>
        <Item value="paste" icon={<AinaIcon name="clipboard-paste" />}>
          {t.row.paste}
        </Item>
        <MenuSeparator className="aina-menu-separator" />
        <Item value="delete" icon={<AinaIcon name="trash-bin-minimalistic" />} destructive>
          {t.row.delete}
        </Item>
      </MenuContent>
    </Menu>
  )
}

export function SummaryMenu({
  controller,
  columns,
  chosen,
  onChoose,
}: {
  controller: MenuController
  columns: readonly Column[]
  chosen: { readonly [columnId: string]: SummaryKind }
  onChoose: (columnId: string, kind: SummaryKind | null) => void
}) {
  return (
    <Menu presentation="auto" controller={controller}>
      <MenuContent<string> className="aina-menu" side="top" align="start" sideOffset={2}>
        {({ payload }) => {
          const column = columns.find((c) => c.id === payload)
          if (!column) return null
          const offered = summariesOf(column.type)
          return (
            <MenuRadioGroup
              value={chosen[column.id] ?? 'off'}
              onValueChange={(v) => onChoose(column.id, summaryKinds.find((k) => k === v) ?? null)}
            >
              {(['off', ...offered] as const).map((k) => (
                <MenuRadioItem key={k} value={k} className="aina-menu-item" closeOnSelect>
                  <span className="aina-menu-icon db-menu-check">
                    <MenuItemIndicator>
                      <AinaIcon name="check" />
                    </MenuItemIndicator>
                  </span>
                  {t.summary[k]}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          )
        }}
      </MenuContent>
    </Menu>
  )
}
