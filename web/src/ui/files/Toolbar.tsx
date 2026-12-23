import { createFileInputController, FileInput } from '@ui-sdk/react/file-input'
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemIcon,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from '@ui-sdk/react/menu'
import {
  ArrowLeft,
  ArrowUpDown,
  Check,
  FolderInput,
  FolderPlus,
  FolderUp,
  ListFilter,
  MoreHorizontal,
  RotateCcw,
  Search,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { useState } from 'react'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { useMediaQuery } from '../hooks'
import { type Family, type Filter, noFilter, type Sort, type SortKey } from './rows'

const families = Object.keys(text.files.family) as Family[]
const sortKeys = Object.keys(text.files.sortBy) as SortKey[]

function Tick() {
  return (
    <MenuItemIndicator className="menu-icon" keepMounted>
      <Check size={15} strokeWidth={2.25} aria-hidden="true" />
    </MenuItemIndicator>
  )
}

/** Finds, sorts and adds. With several rows selected it becomes what can be done to all of them. */
export function Toolbar({
  filter,
  sort,
  tags,
  readOnly,
  trash,
  onFilter,
  onSort,
  onPick,
  onNewFolder,
  onTrash,
}: {
  filter: Filter
  sort: Sort
  tags: readonly string[]
  readOnly: boolean
  trash: boolean
  onFilter: (f: Filter) => void
  onSort: (s: Sort) => void
  onPick: (files: readonly File[]) => void
  onNewFolder: () => void
  onTrash: (open: boolean) => void
}) {
  const [files] = useState(createFileInputController)
  const [folder] = useState(createFileInputController)
  // Phones have no folder picker; the button would open an ordinary one that finds nothing.
  const coarse = useMediaQuery('(pointer: coarse)')
  const active = (filter.family ? 1 : 0) + filter.tags.length
  const guest = useWorkspace((s) => s.guest)

  const more = (value: string) => {
    if (value === 'folder') folder.open()
    else if (value === 'new-folder') onNewFolder()
    else if (value === 'trash') onTrash(true)
  }

  return (
    <div className="files-bar">
      {trash ? (
        <button type="button" className="button ghost" onClick={() => onTrash(false)}>
          <ArrowLeft size={16} strokeWidth={1.75} aria-hidden="true" />
          {text.files.back}
        </button>
      ) : null}
      <div className="files-search">
        <Search size={16} strokeWidth={1.75} aria-hidden="true" />
        <input
          type="search"
          className="input"
          aria-label={text.files.search}
          placeholder={text.files.search}
          value={filter.query}
          autoComplete="off"
          enterKeyHint="search"
          onChange={(e) => onFilter({ ...filter, query: e.target.value })}
        />
        {filter.query ? (
          <button
            type="button"
            className="icon-button small"
            aria-label={text.files.clearSearch}
            onClick={() => onFilter({ ...filter, query: '' })}
          >
            <X size={14} strokeWidth={2} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <Menu
        onAction={(value) => {
          if (value === 'clear') onFilter({ ...noFilter, query: filter.query })
        }}
      >
        <MenuTrigger
          className="button ghost files-tool"
          aria-label={active ? text.files.filterActive(active) : text.files.filter}
          data-active={active ? '' : undefined}
        >
          <ListFilter size={16} strokeWidth={1.75} aria-hidden="true" />
          <span className="files-tool-label">{text.files.filter}</span>
          {active ? <span className="files-tool-count">{active}</span> : null}
        </MenuTrigger>
        <MenuContent className="menu files-filter-menu" align="end" sideOffset={4}>
          <MenuGroup>
            <MenuGroupLabel className="menu-label">{text.files.filterType}</MenuGroupLabel>
            {families.map((f) => (
              <MenuCheckboxItem
                key={f}
                value={`family:${f}`}
                className="menu-item"
                checked={filter.family === f}
                onCheckedChange={(on) => onFilter({ ...filter, family: on ? f : null })}
              >
                <Tick />
                {text.files.family[f]}
              </MenuCheckboxItem>
            ))}
          </MenuGroup>
          <MenuSeparator className="menu-separator" />
          <MenuGroup>
            <MenuGroupLabel className="menu-label">{text.files.filterTags}</MenuGroupLabel>
            {tags.length ? (
              tags.map((t) => (
                <MenuCheckboxItem
                  key={t}
                  value={`tag:${t}`}
                  className="menu-item"
                  checked={filter.tags.includes(t)}
                  onCheckedChange={(on) =>
                    onFilter({ ...filter, tags: on ? [...filter.tags, t] : filter.tags.filter((x) => x !== t) })
                  }
                >
                  <Tick />
                  {t}
                </MenuCheckboxItem>
              ))
            ) : (
              <p className="menu-note">{text.files.noTags}</p>
            )}
          </MenuGroup>
          {active ? (
            <>
              <MenuSeparator className="menu-separator" />
              <MenuItem value="clear" className="menu-item">
                {text.files.clearFilter}
              </MenuItem>
            </>
          ) : null}
        </MenuContent>
      </Menu>

      <Menu>
        <MenuTrigger className="button ghost files-tool files-sort-menu" aria-label={text.files.sort}>
          <ArrowUpDown size={16} strokeWidth={1.75} aria-hidden="true" />
        </MenuTrigger>
        <MenuContent className="menu" align="end" sideOffset={4}>
          <MenuRadioGroup
            value={sort.key}
            onValueChange={(value) => {
              const key = sortKeys.find((k) => k === value)
              if (key) onSort({ ...sort, key })
            }}
          >
            <MenuGroupLabel className="menu-label">{text.files.sort}</MenuGroupLabel>
            {sortKeys.map((k) => (
              <MenuRadioItem key={k} value={k} className="menu-item">
                <Tick />
                {text.files.sortBy[k]}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
          <MenuSeparator className="menu-separator" />
          <MenuRadioGroup
            value={sort.descending ? 'down' : 'up'}
            onValueChange={(value) => onSort({ ...sort, descending: value === 'down' })}
          >
            <MenuRadioItem value="up" className="menu-item">
              <Tick />
              {text.files.ascending}
            </MenuRadioItem>
            <MenuRadioItem value="down" className="menu-item">
              <Tick />
              {text.files.descending}
            </MenuRadioItem>
          </MenuRadioGroup>
        </MenuContent>
      </Menu>

      {trash || guest ? null : (
        <>
          <Menu onAction={more}>
            <MenuTrigger className="button ghost files-tool" aria-label={text.files.more}>
              <MoreHorizontal size={17} strokeWidth={1.75} aria-hidden="true" />
            </MenuTrigger>
            <MenuContent className="menu" align="end" sideOffset={4}>
              {readOnly ? null : (
                <>
                  {coarse ? null : (
                    <MenuItem value="folder" className="menu-item">
                      <MenuItemIcon className="menu-icon">
                        <FolderUp size={16} strokeWidth={1.75} />
                      </MenuItemIcon>
                      {text.files.upload.folder}
                    </MenuItem>
                  )}
                  <MenuItem value="new-folder" className="menu-item">
                    <MenuItemIcon className="menu-icon">
                      <FolderPlus size={16} strokeWidth={1.75} />
                    </MenuItemIcon>
                    {text.files.newFolder}
                  </MenuItem>
                  <MenuSeparator className="menu-separator" />
                </>
              )}
              <MenuItem value="trash" className="menu-item">
                <MenuItemIcon className="menu-icon">
                  <Trash2 size={16} strokeWidth={1.75} />
                </MenuItemIcon>
                {text.files.trash}
              </MenuItem>
            </MenuContent>
          </Menu>
          {readOnly ? null : (
            <button type="button" className="button primary" onClick={() => files.open()}>
              <Upload size={16} strokeWidth={1.75} aria-hidden="true" />
              {text.files.upload.files}
            </button>
          )}
        </>
      )}
      <FileInput
        multiple
        controller={files}
        value={[]}
        onValueChange={(value) => onPick(value)}
        announcement={() => null}
      />
      <FileInput
        directory
        controller={folder}
        value={[]}
        onValueChange={(value) => onPick(value)}
        announcement={() => null}
      />
    </div>
  )
}

export function SelectionBar({
  count,
  trash,
  readOnly,
  onMove,
  onTag,
  onDelete,
  onRestore,
  onClear,
}: {
  count: number
  trash: boolean
  readOnly: boolean
  onMove: () => void
  onTag: () => void
  onDelete: () => void
  onRestore: () => void
  onClear: () => void
}) {
  return (
    <section className="files-bar files-selection" aria-label={text.files.selected(count)}>
      <button type="button" className="icon-button" aria-label={text.files.clearSelection} onClick={onClear}>
        <X size={17} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <span className="files-selected" role="status">
        {text.files.selected(count)}
      </span>
      {readOnly ? null : trash ? (
        <button type="button" className="button" onClick={onRestore}>
          <RotateCcw size={16} strokeWidth={1.75} aria-hidden="true" />
          {text.files.restore}
        </button>
      ) : (
        <>
          <button type="button" className="button" onClick={onMove}>
            <FolderInput size={16} strokeWidth={1.75} aria-hidden="true" />
            {text.files.moveShort}
          </button>
          <button type="button" className="button" onClick={onTag}>
            <Tag size={16} strokeWidth={1.75} aria-hidden="true" />
            {text.files.field.tags}
          </button>
          <button type="button" className="button danger" onClick={onDelete}>
            <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
            {text.files.delete}
          </button>
        </>
      )}
    </section>
  )
}
