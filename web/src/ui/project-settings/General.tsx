import { AinaIcon, Button, Input } from '@aina/ui'
import { isComposing } from '@ui-sdk/core'
import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/react/popover'
import { useId, useRef, useState } from 'react'
import { can, canNameProject, type Project, projectKey } from '../../domain'
import { workspace } from '../../state/workspace'
import { text } from '../../text'
import { IconPickerBody } from '../IconPicker'
import { ProjectIcon } from '../icons'
import { SettingRow } from '../parts'
import DeleteProject from '../share/DeleteProject'
import { changeLifecycle } from '../sidebar/RowMenu'

const t = text.projectSettings

/** What the project is called, and whether it is in use at all. */
export default function General({ project }: { project: Project }) {
  const owner = can(project, 'owner')
  const nameable = canNameProject(project)
  return (
    <>
      <div className="project-identity">
        {nameable ? <IconChoice project={project} /> : <span className="project-glyph">{glyph(project)}</span>}
        {nameable ? (
          <Name project={project} />
        ) : (
          <dl className="project-name">
            <dt className="aina-label">{t.name}</dt>
            <dd>{project.name}</dd>
          </dl>
        )}
      </div>
      {owner ? <Lifecycle project={project} /> : null}
    </>
  )
}

const glyph = (project: Project) => <ProjectIcon project={project} size={28} />

function IconChoice({ project }: { project: Project }) {
  const [picking, setPicking] = useState(false)
  return (
    <Popover open={picking} onOpenChange={setPicking}>
      <PopoverTrigger className="project-glyph" aria-label={text.nodeMenu.changeIconOf(project.name)}>
        {glyph(project)}
      </PopoverTrigger>
      <PopoverContent className="aina-popover icon-picker" side="bottom" align="start" sideOffset={6}>
        <IconPickerBody
          chosen={project.icon}
          onPick={(icon) => {
            setPicking(false)
            void workspace.setIcon(projectKey(project.id), icon)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

/** Saved by Enter or by leaving the field. Escape, or an empty field, goes back to the name it has. */
function Name({ project }: { project: Project }) {
  const id = useId()
  /** `from`: the name when typing began. One given by someone else meanwhile does not replace what is typed. */
  const [typed, setTyped] = useState<{ from: string; value: string } | null>(null)
  const composing = useRef(false)
  const commit = () => {
    if (!typed) return
    setTyped(null)
    const name = typed.value.trim()
    if (name && name !== typed.from) void workspace.rename(projectKey(project.id), name)
  }
  return (
    <div className="project-name">
      <label className="aina-label" htmlFor={id}>
        {t.name}
      </label>
      <Input
        id={id}
        value={typed ? typed.value : project.name}
        autoComplete="off"
        enterKeyHint="done"
        spellCheck={false}
        onChange={(e) => {
          const { value } = e.currentTarget
          setTyped((was) => ({ from: was?.from ?? project.name, value }))
        }}
        onCompositionStart={() => {
          composing.current = true
        }}
        onCompositionEnd={() => {
          composing.current = false
        }}
        onKeyDown={(e) => {
          // While an input method is composing, Enter and Escape are its own.
          if (composing.current || isComposing(e)) return e.stopPropagation()
          if (e.key === 'Enter') {
            e.preventDefault()
            commit()
          } else if (e.key === 'Escape' && typed) {
            // The first Escape drops what was typed, the next one closes the dialog.
            e.preventDefault()
            e.stopPropagation()
            setTyped(null)
          }
        }}
        onBlur={commit}
      />
    </div>
  )
}

/** Set apart from the rest: what takes a project out of use, and then for good. */
function Lifecycle({ project }: { project: Project }) {
  const [asking, setAsking] = useState(false)
  const { lifecycle } = project
  const [label, hint] =
    lifecycle === 'active'
      ? [text.projectMenu.retire, t.retireHint]
      : lifecycle === 'draft'
        ? [text.projectMenu.keepDraft, t.draftHint]
        : [text.projectMenu.activate, t.activateHint]
  return (
    <section className="project-lifecycle" aria-label={t.lifecycle}>
      <SettingRow title={label} hint={hint}>
        {(tied) => (
          <Button
            {...tied}
            onClick={() => void changeLifecycle(project, lifecycle === 'active' ? 'retired' : 'active')}
          >
            <AinaIcon name={lifecycle === 'active' ? 'archive' : 'archive-up'} />
            {label}
          </Button>
        )}
      </SettingRow>
      <SettingRow title={t.delete} hint={t.deleteHint}>
        {(tied) => (
          <Button {...tied} danger onClick={() => setAsking(true)}>
            <AinaIcon name="trash-bin-trash" />
            {text.share.deleteOpen}
          </Button>
        )}
      </SettingRow>
      <DeleteProject project={project} open={asking} onOpenChange={setAsking} />
    </section>
  )
}
