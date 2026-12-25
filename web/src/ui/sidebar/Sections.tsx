/** The headings of the person's own sections, and the box a new one is named in (docs/decisions/69). */
import { AinaIcon } from '@aina/ui'
import { Menu, MenuContent, MenuItem, MenuItemIcon, MenuSeparator, MenuTrigger } from '@ui-sdk/react/menu'
import { useEffect, useRef } from 'react'
import type { Project, Section, SectionId } from '../../domain'
import { notify } from '../../state/feedback'
import { useWorkspace, workspace } from '../../state/workspace'
import { text } from '../../text'
import { InlineRename } from '../InlineRename'
import { SectionTree } from './SectionTree'
import { useProjectDrag } from './section-drag'

type Tree = { currentKey: string | null; helpId: string; beside: boolean | undefined }

/** How long a press on the name waits for a second one, which names the section instead of folding it. */
const DOUBLE_MS = 250

/** Gives the focus to what matches, once it is drawn, in the list `from` is in. */
const focusIn = (from: Element | null, selector: string) => {
  const sidebar = from?.closest('.sidebar')
  requestAnimationFrame(() => sidebar?.querySelector<HTMLElement>(selector)?.focus())
}
const toggleOf = (id: string) => `[data-drop-section="${CSS.escape(id)}"] .section-toggle`

export function CustomSection({ section, projects, ...tree }: Tree & { section: Section; projects: Project[] }) {
  const folded = useWorkspace(() => workspace.isFolded(section.id))
  const naming = useWorkspace((s) => s.namingSection === section.id)
  const target = useProjectDrag((d) => d?.over?.section === section.id)
  return (
    <section
      className="sidebar-section"
      aria-label={section.name}
      data-drop-section={section.id}
      data-drop-target={target ? '' : undefined}
    >
      <Heading section={section} folded={folded} naming={naming} />
      <div hidden={folded}>
        <SectionTree label={section.name} projects={projects} section={section.id} {...tree} />
        {projects.length ? null : <p className="sidebar-empty">{text.sections.empty}</p>}
      </div>
    </section>
  )
}

function Heading({ section, folded, naming }: { section: Section; folded: boolean; naming: boolean }) {
  const head = useRef<HTMLDivElement>(null)
  const sections = useWorkspace((s) => s.sections)
  const at = sections.findIndex((s) => s.id === section.id)

  /** The press on the name that has not folded yet, or how one that did is taken back. */
  const pressed = useRef<{ timer: ReturnType<typeof setTimeout>; folded: boolean } | null>(null)
  const forget = () => {
    if (pressed.current) clearTimeout(pressed.current.timer)
    pressed.current = null
  }
  useEffect(() => () => clearTimeout(pressed.current?.timer), [])

  const press = (onName: boolean, count: number) => {
    // From the keyboard, or beside the name: nothing to wait for.
    if (!onName || count === 0) return workspace.toggleSection(section.id)
    if (count > 1) return
    forget()
    const toggle = () => workspace.toggleSection(section.id)
    pressed.current = { timer: setTimeout(toggle, DOUBLE_MS), folded: workspace.isFolded(section.id) }
  }
  const name = () => {
    const was = pressed.current?.folded
    forget()
    // A slow pair of presses folded it on the first.
    if (was !== undefined && workspace.isFolded(section.id) !== was) workspace.toggleSection(section.id)
    workspace.nameSection(section.id)
  }

  const remove = () => {
    const near = sections[at + 1] ?? sections[at - 1]
    const from = head.current
    focusIn(from, near ? toggleOf(near.id) : '.section-new')
    void workspace.deleteSection(section.id).then((putBack) => {
      if (!putBack) return
      notify(text.sections.deleted(section.name), {
        duration: 8000,
        action: { label: text.toast.restore, onAction: putBack },
      })
    })
  }

  const done = () => {
    workspace.nameSection(null)
    focusIn(head.current, toggleOf(section.id))
  }

  return (
    <div className="sidebar-section-head" ref={head}>
      {naming ? (
        <InlineRename
          className="tree-rename section-rename"
          initial={section.name}
          onCommit={(value) => {
            done()
            void workspace.renameSection(section.id, value)
          }}
          onCancel={done}
        />
      ) : (
        <h2 className="section-heading">
          <button
            type="button"
            className="section-toggle"
            aria-expanded={!folded}
            onClick={(e) => press(!!(e.target as Element).closest('.section-name'), e.detail)}
            onKeyDown={(e) => {
              if (e.key !== 'F2') return
              e.preventDefault()
              workspace.nameSection(section.id)
            }}
          >
            {/* biome-ignore lint/a11y/noStaticElementInteractions: the keyboard renames with F2 or the menu */}
            <span className="section-name" onDoubleClick={name}>
              {section.name}
            </span>
            <AinaIcon name="alt-arrow-right" />
          </button>
        </h2>
      )}
      <Menu
        onAction={(value) => {
          if (value === 'rename') workspace.nameSection(section.id)
          else if (value === 'up') void workspace.moveSection(section.id, sections[at - 2]?.id ?? null)
          else if (value === 'down') void workspace.moveSection(section.id, sections[at + 1]?.id ?? null)
          else if (value === 'delete') remove()
        }}
      >
        <MenuTrigger
          className="aina-icon-button section-more"
          aria-label={text.sidebar.more(section.name)}
          data-small=""
        >
          <AinaIcon name="menu-dots" />
        </MenuTrigger>
        <MenuContent className="aina-menu" align="start" sideOffset={4}>
          <MenuItem value="rename" className="aina-menu-item">
            <MenuItemIcon className="aina-menu-icon">
              <AinaIcon name="pen" />
            </MenuItemIcon>
            {text.nodeMenu.rename}
          </MenuItem>
          <MenuItem value="up" className="aina-menu-item" disabled={at <= 0}>
            <MenuItemIcon className="aina-menu-icon">
              <AinaIcon name="arrow-up" />
            </MenuItemIcon>
            {text.sections.moveUp}
          </MenuItem>
          <MenuItem value="down" className="aina-menu-item" disabled={at >= sections.length - 1}>
            <MenuItemIcon className="aina-menu-icon">
              <AinaIcon name="arrow-down" />
            </MenuItemIcon>
            {text.sections.moveDown}
          </MenuItem>
          <MenuSeparator className="aina-menu-separator" />
          <MenuItem value="delete" className="aina-menu-item" destructive>
            <MenuItemIcon className="aina-menu-icon">
              <AinaIcon name="trash-bin-trash" />
            </MenuItemIcon>
            {text.sections.delete}
          </MenuItem>
        </MenuContent>
      </Menu>
    </div>
  )
}

/** A section that is only a box to type its name in. It is made once it has one. */
export function NewSection() {
  const box = useRef<HTMLDivElement>(null)
  return (
    <section className="sidebar-section" aria-label={text.sections.add} ref={box}>
      <div className="sidebar-section-head">
        <InlineRename
          className="tree-rename section-rename"
          initial=""
          onCommit={(value) => {
            const sidebar = box.current?.closest('.sidebar') ?? null
            workspace.nameSection(null)
            const id: SectionId = workspace.createSection(value, [])
            focusIn(sidebar, toggleOf(id))
          }}
          onCancel={() => {
            focusIn(box.current, '.section-new')
            workspace.nameSection(null)
          }}
        />
      </div>
    </section>
  )
}
