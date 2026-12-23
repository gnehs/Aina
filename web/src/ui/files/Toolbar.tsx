import { Button, IconButton } from '@aina/ui'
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
    <MenuItemIndicator className="aina-menu-icon" keepMounted>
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
        <Button variant="ghost" onClick={() => onTrash(false)}>
          <ArrowLeft size={16} strokeWidth={1.75} aria-hidden="true" />
          {text.files.back}
        </Button>
      ) : null}
      <div className="files-search">
        <Search size={16} strokeWidth={1.75} aria-hidden="true" />
        <input
          type="search"
          className="aina-input"
          aria-label={text.files.search}
          placeholder={text.files.search}
          value={filter.query}
          autoComplete="off"
          enterKeyHint="search"
          onChange={(e) => onFilter({ ...filter, query: e.target.value })}
        />
        {filter.query ? (
          <IconButton small label={text.files.clearSearch} onClick={() => onFilter({ ...filter, query: '' })}>
            <X size={14} strokeWidth={2} aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>

      <Menu
        onAction={(value) => {
          if (value === 'clear') onFilter({ ...noFilter, query: filter.query })
        }}
      >
        <MenuTrigger
          className="aina-button files-tool"
          data-variant="ghost"
          aria-label={active ? text.files.filterActive(active) : text.files.filter}
          data-active={active ? '' : undefined}
        >
          <ListFilter size={16} strokeWidth={1.75} aria-hidden="true" />
          <span className="files-tool-label">{text.files.filter}</span>
          {active ? <span className="files-tool-count">{active}</span> : null}
        </MenuTrigger>
        <MenuContent className="aina-menu files-filter-menu" align="end" sideOffset={4}>
          <MenuGroup>
            <MenuGroupLabel className="aina-menu-label">{text.files.filterType}</MenuGroupLabel>
            {families.map((f) => (
              <MenuCheckboxItem
                key={f}
                value={`family:${f}`}
                className="aina-menu-item"
                checked={filter.family === f}
                onCheckedChange={(on) => onFilter({ ...filter, family: on ? f : null })}
              >
                <Tick />
                {text.files.family[f]}
              </MenuCheckboxItem>
            ))}
          </MenuGroup>
          <MenuSeparator className="aina-menu-separator" />
          <MenuGroup>
            <MenuGroupLabel className="aina-menu-label">{text.files.filterTags}</MenuGroupLabel>
            {tags.length ? (
              tags.map((t) => (
                <MenuCheckboxItem
                  key={t}
                  value={`tag:${t}`}
                  className="aina-menu-item"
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
              <MenuSeparator className="aina-menu-separator" />
              <MenuItem value="clear" className="aina-menu-item">
                {text.files.clearFilter}
              </MenuItem>
            </>
          ) : null}
        </MenuContent>
      </Menu>

      <Menu>
        <MenuTrigger
          className="aina-button files-tool files-sort-menu"
          data-variant="ghost"
          aria-label={text.files.sort}
        >
          <ArrowUpDown size={16} strokeWidth={1.75} aria-hidden="true" />
        </MenuTrigger>
        <MenuContent className="aina-menu" align="end" sideOffset={4}>
          <MenuRadioGroup
            value={sort.key}
            onValueChange={(value) => {
              const key = sortKeys.find((k) => k === value)
              if (key) onSort({ ...sort, key })
            }}
          >
            <MenuGroupLabel className="aina-menu-label">{text.files.sort}</MenuGroupLabel>
            {sortKeys.map((k) => (
              <MenuRadioItem key={k} value={k} className="aina-menu-item">
                <Tick />
                {text.files.sortBy[k]}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
          <MenuSeparator className="aina-menu-separator" />
          <MenuRadioGroup
            value={sort.descending ? 'down' : 'up'}
            onValueChange={(value) => onSort({ ...sort, descending: value === 'down' })}
          >
            <MenuRadioItem value="up" className="aina-menu-item">
              <Tick />
              {text.files.ascending}
            </MenuRadioItem>
            <MenuRadioItem value="down" className="aina-menu-item">
              <Tick />
              {text.files.descending}
            </MenuRadioItem>
          </MenuRadioGroup>
        </MenuContent>
      </Menu>

      {trash || guest ? null : (
        <>
          <Menu onAction={more}>
            <MenuTrigger className="aina-button files-tool" data-variant="ghost" aria-label={text.files.more}>
              <MoreHorizontal size={17} strokeWidth={1.75} aria-hidden="true" />
            </MenuTrigger>
            <MenuContent className="aina-menu" align="end" sideOffset={4}>
              {readOnly ? null : (
                <>
                  {coarse ? null : (
                    <MenuItem value="folder" className="aina-menu-item">
                      <MenuItemIcon className="aina-menu-icon">
                        <FolderUp size={16} strokeWidth={1.75} />
                      </MenuItemIcon>
                      {text.files.upload.folder}
                    </MenuItem>
                  )}
                  <MenuItem value="new-folder" className="aina-menu-item">
                    <MenuItemIcon className="aina-menu-icon">
                      <FolderPlus size={16} strokeWidth={1.75} />
                    </MenuItemIcon>
                    {text.files.newFolder}
                  </MenuItem>
                  <MenuSeparator className="aina-menu-separator" />
                </>
              )}
              <MenuItem value="trash" className="aina-menu-item">
                <MenuItemIcon className="aina-menu-icon">
                  <Trash2 size={16} strokeWidth={1.75} />
                </MenuItemIcon>
                {text.files.trash}
              </MenuItem>
            </MenuContent>
          </Menu>
          {readOnly ? null : (
            <Button variant="primary" onClick={() => files.open()}>
              <Upload size={16} strokeWidth={1.75} aria-hidden="true" />
              {text.files.upload.files}
            </Button>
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
      <IconButton label={text.files.clearSelection} onClick={onClear}>
        <X size={17} strokeWidth={1.75} aria-hidden="true" />
      </IconButton>
      <span className="files-selected" role="status">
        {text.files.selected(count)}
      </span>
      {readOnly ? null : trash ? (
        <Button onClick={onRestore}>
          <RotateCcw size={16} strokeWidth={1.75} aria-hidden="true" />
          {text.files.restore}
        </Button>
      ) : (
        <>
          <Button onClick={onMove}>
            <FolderInput size={16} strokeWidth={1.75} aria-hidden="true" />
            {text.files.moveShort}
          </Button>
          <Button onClick={onTag}>
            <Tag size={16} strokeWidth={1.75} aria-hidden="true" />
            {text.files.field.tags}
          </Button>
          <Button danger onClick={onDelete}>
            <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
            {text.files.delete}
          </Button>
        </>
      )}
    </section>
  )
}
