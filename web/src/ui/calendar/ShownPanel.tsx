/** 顯示哪些: what is ticked is on the calendar. Each tick takes effect at once. */
import { AinaIcon, Checkbox } from '@aina/ui'
import type { ReactNode } from 'react'
import type { NodeId, ProjectId } from '../../domain'
import { text } from '../../text'
import type { PopoverController } from '../kinds/database/ToolPopover'
import { ToolPopover } from '../kinds/database/ToolPopover'
import { type Change, countOff, isProjectTicked, type ProjectChoice, projectChanges } from './choices'

const t = text.calendar

export function ShownPanel({
  choices,
  names,
  controller,
  onOpenChange,
  onChange,
  children,
}: {
  choices: readonly ProjectChoice[]
  /** The name of each project, on the calendar of all; null on a project's own, which lists databases only. */
  names: ReadonlyMap<ProjectId, string> | null
  controller: PopoverController
  onOpenChange: (open: boolean) => void
  onChange: (changes: readonly Change[]) => void
  /** Stands under the list. */
  children?: ReactNode
}) {
  const off = countOff(choices)
  const database = (
    projectId: ProjectId,
    { nodeId, title, on }: { nodeId: NodeId; title: string; on: boolean },
    disabled: boolean,
  ) => (
    <li key={nodeId}>
      <Checkbox
        checked={on}
        disabled={disabled}
        onChange={(e) => onChange([{ projectId, nodeId, shown: e.target.checked }])}
      >
        {title}
      </Checkbox>
    </li>
  )
  return (
    <ToolPopover
      icon={<AinaIcon name="eye" />}
      label={t.shown}
      count={off}
      badge={t.shownOff(off)}
      controller={controller}
      onOpenChange={onOpenChange}
    >
      <ul className="cal-shown">
        {names
          ? choices.map((choice) => (
              <li key={choice.projectId}>
                <Checkbox
                  checked={isProjectTicked(choice)}
                  onChange={(e) => onChange(projectChanges(choice, e.target.checked))}
                >
                  {names.get(choice.projectId) ?? ''}
                </Checkbox>
                {choice.databases.length > 1 ? (
                  <ul>{choice.databases.map((d) => database(choice.projectId, d, !choice.on))}</ul>
                ) : null}
              </li>
            ))
          : choices.flatMap((c) => c.databases.map((d) => database(c.projectId, d, false)))}
      </ul>
      {children}
    </ToolPopover>
  )
}
