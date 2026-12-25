import { AinaIcon } from '@aina/ui'
import { Toolbar, ToolbarButton, ToolbarSeparator } from '@ui-sdk/react/toolbar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'
import { Fragment, type KeyboardEvent, type ReactNode } from 'react'
import { text } from '../../../text'
import type { FormatName } from './format'

export type CommandName = FormatName | 'image' | 'database'
type Command = {
  name: CommandName
  icon: ReactNode
  label: () => string
  /** With ⌘ on a Mac and Ctrl elsewhere, the same as in the doc editor. */
  key?: { letter: string; shift?: true }
}

const item = (name: string) => () => text.doc.editor.items[name] ?? name

/** The buttons in their groups. Only what a doc can store (decision 47). */
const GROUPS: Command[][] = [
  [
    { name: 'bold', icon: <AinaIcon name="text-bold" />, label: () => text.doc.toolbar.bold, key: { letter: 'b' } },
    {
      name: 'italic',
      icon: <AinaIcon name="text-italic" />,
      label: () => text.doc.toolbar.italic,
      key: { letter: 'i' },
    },
    {
      name: 'strike',
      icon: <AinaIcon name="text-cross" />,
      label: () => text.doc.toolbar.strike,
      key: { letter: 's', shift: true },
    },
    { name: 'code', icon: <AinaIcon name="code" />, label: () => text.doc.toolbar.code, key: { letter: 'e' } },
  ],
  [
    { name: 'heading', icon: <AinaIcon name="text-heading" />, label: () => text.doc.editor.heading },
    { name: 'quote', icon: <AinaIcon name="quote" />, label: item('quote') },
    { name: 'bullet', icon: <AinaIcon name="list-unordered" />, label: item('bullet_list') },
    { name: 'numbered', icon: <AinaIcon name="list-ordered" />, label: item('numbered_list') },
    { name: 'check', icon: <AinaIcon name="list-check" />, label: item('check_list') },
  ],
  [
    { name: 'link', icon: <AinaIcon name="link" />, label: () => text.doc.toolbar.link },
    { name: 'image', icon: <AinaIcon name="gallery" />, label: item('image') },
    { name: 'database', icon: <AinaIcon name="database" />, label: () => text.doc.embed.database.name },
    { name: 'table', icon: <AinaIcon name="table" />, label: item('table') },
    { name: 'codeBlock', icon: <AinaIcon name="code-square" />, label: item('code_block') },
    { name: 'divider', icon: <AinaIcon name="minus" />, label: item('divider') },
  ],
]

const APPLE = /Mac|iP(hone|ad|od)/.test(navigator.platform)
const shown = ({ letter, shift }: NonNullable<Command['key']>) =>
  APPLE ? `${shift ? '⇧' : ''}⌘${letter.toUpperCase()}` : `Ctrl ${shift ? 'Shift ' : ''}${letter.toUpperCase()}`
const spoken = ({ letter, shift }: NonNullable<Command['key']>) =>
  `${APPLE ? 'Meta' : 'Control'}+${shift ? 'Shift+' : ''}${letter.toUpperCase()}`

/** The command these keys ask for. On a Mac, Ctrl and a letter move the cursor and are left alone. */
export function commandOf(e: KeyboardEvent): CommandName | undefined {
  if (!(APPLE ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) || e.altKey) return undefined
  const letter = e.key.toLowerCase()
  return GROUPS.flat().find((c) => c.key?.letter === letter && !!c.key.shift === e.shiftKey)?.name
}

export function FormatToolbar({ run }: { run: (name: CommandName) => void }) {
  return (
    <Toolbar
      className="doc-toolbar"
      aria-label={text.doc.markdown.toolbar}
      // A press leaves the focus, and a phone's keyboard, where they are.
      onMouseDown={(e) => e.preventDefault()}
    >
      {GROUPS.map((group, i) => (
        <Fragment key={group[0]?.name}>
          {i ? <ToolbarSeparator className="doc-toolbar-line" /> : null}
          {group.map(({ name, icon, label, key }) => (
            <Tooltip key={name}>
              <ToolbarButton
                render={
                  <TooltipTrigger
                    className="aina-icon-button"
                    aria-label={label()}
                    aria-keyshortcuts={key && spoken(key)}
                    onClick={() => run(name)}
                  >
                    {icon}
                  </TooltipTrigger>
                }
              />
              <TooltipContent className="tooltip" side="bottom">
                {label()}
                {key ? <span className="doc-toolbar-keys">{shown(key)}</span> : null}
              </TooltipContent>
            </Tooltip>
          ))}
        </Fragment>
      ))}
    </Toolbar>
  )
}
