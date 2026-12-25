/** How much of the disk each project takes (docs/decisions/67-storage-usage.md). It shows, and changes nothing. */
import { Badge, Collapsible, DetailList, DetailRow } from '@aina/ui'
import { useCallback, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { text } from '../../text'
import { fileSize } from '../format'
import { ProjectIcon } from '../icons'
import { Reading, Section, useReading } from './parts'

type Answer = Output<'projects.usage'>
type Project = Answer['mine'][number] & { readonly owner?: string }

const largestFirst = (projects: readonly Project[]) => [...projects].sort((a, b) => b.total - a.total)

/** What takes nothing is left out; what cannot be measured goes last. */
const partsOf = ({ parts }: Project) =>
  (Object.entries(parts) as [keyof Project['parts'], number | null][])
    .filter(([, bytes]) => bytes !== 0)
    .sort(([, a], [, b]) => (b ?? -1) - (a ?? -1))

function Projects({ projects }: { projects: readonly Project[] }) {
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
                  {p.owner === undefined ? null : <small>{p.owner}</small>}
                  {Object.values(p.parts).includes(null) ? <small>{t.partial}</small> : null}
                </span>
                <span className="usage-size">{fileSize(p.total)}</span>
              </span>
            }
          >
            <DetailList>
              {partsOf(p).map(([part, bytes]) => (
                <DetailRow key={part} label={t.parts[part]}>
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
        {mine.length ? <Projects projects={mine} /> : <p className="muted">{t.none}</p>}
      </Section>
      {others?.length ? (
        <Section title={t.others}>
          <Projects projects={others} />
        </Section>
      ) : null}
    </>
  )
}
