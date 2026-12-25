/** How much of the disk each project takes (docs/decisions/67-storage-usage.md), and the owner's button for what is cleared by itself (74). */
import { Badge, Button, Collapsible, DetailList, DetailRow } from '@aina/ui'
import { useCallback, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { notify, reportFailure } from '../../state/feedback'
import { text } from '../../text'
import { fileSize } from '../format'
import { ProjectIcon } from '../icons'
import { Reading, Section, useReading } from './parts'

type Answer = Output<'projects.usage'>
type Project = NonNullable<Answer['others']>[number] | Answer['mine'][number]

const largestFirst = (projects: readonly Project[]) => [...projects].sort((a, b) => b.total - a.total)

/** What takes nothing is left out; what cannot be measured goes last. */
const partsOf = ({ parts }: Project) =>
  (Object.entries(parts) as [keyof Project['parts'], number | null][])
    .filter(([, bytes]) => bytes !== 0)
    .sort(([, a], [, b]) => (b ?? -1) - (a ?? -1))

/** `onCleared` reads the sizes again. The button may be gone by then, so whoever pressed it stands at the project. */
function Clear({ project, onCleared }: { project: Answer['mine'][number]; onCleared: () => Promise<void> }) {
  const t = text.usage
  const [busy, setBusy] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const clear = async () => {
    setBusy(true)
    try {
      const { cleared } = await api.call('projects.clear_terminal', { projectId: project.id })
      notify(cleared === null ? t.clearing : cleared ? t.cleared(fileSize(cleared)) : t.nothingToClear)
      if (document.activeElement === button.current)
        button.current?.closest('details')?.querySelector('summary')?.focus()
      await onCleared()
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button ref={button} small busy={busy} aria-label={t.clearOf(project.name)} onClick={() => void clear()}>
      {t.clear}
    </Button>
  )
}

function Projects({ projects, onCleared }: { projects: readonly Project[]; onCleared: () => Promise<void> }) {
  const t = text.usage
  return (
    <ul className="usage-list">
      {largestFirst(projects).map((p) => (
        <li key={p.id}>
          <Collapsible
            title={
              <span className="usage-project">
                <ProjectIcon project={p} />
                <span className="usage-name">
                  <span>
                    {p.name} {p.state === 'retired' ? <Badge>{text.sidebar.retired}</Badge> : null}
                  </span>
                  {'owner' in p ? <small>{p.owner}</small> : null}
                  {Object.values(p.parts).includes(null) ? <small>{t.partial}</small> : null}
                </span>
                <span className="usage-size">{fileSize(p.total)}</span>
              </span>
            }
          >
            <DetailList>
              {partsOf(p).map(([part, bytes]) => (
                <DetailRow
                  key={part}
                  label={
                    part === 'terminal' && 'clearable' in p && p.clearable ? (
                      <span className="usage-clearable">
                        {t.parts[part]}
                        <small>{t.clearable(fileSize(p.clearable))}</small>
                        <Clear project={p} onCleared={onCleared} />
                      </span>
                    ) : (
                      t.parts[part]
                    )
                  }
                >
                  {bytes === null ? t.unknown : fileSize(bytes)}
                </DetailRow>
              ))}
            </DetailList>
          </Collapsible>
        </li>
      ))}
    </ul>
  )
}

export default function StorageUsage() {
  const t = text.usage
  const [usage, setUsage] = useState<Answer | null>(null)
  const read = useCallback(async () => setUsage(await api.call('projects.usage', {})), [])
  const reads = useReading(read)
  if (!usage) return <Reading of={reads} />
  const { mine, others, freeBytes } = usage
  return (
    <>
      <Section label={t.mine}>
        <DetailList>
          <DetailRow label={t.mine} strong>
            {fileSize(mine.reduce((n, p) => n + p.total, 0))}
          </DetailRow>
          {freeBytes === null ? null : <DetailRow label={t.free}>{fileSize(freeBytes)}</DetailRow>}
        </DetailList>
        {mine.length ? <Projects projects={mine} onCleared={reads.again} /> : <p className="muted">{t.none}</p>}
      </Section>
      {others?.length ? (
        <Section title={t.others}>
          <Projects projects={others} onCleared={reads.again} />
        </Section>
      ) : null}
    </>
  )
}
