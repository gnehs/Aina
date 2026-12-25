/** Which Aina this is, and what to paste into a bug report (docs/decisions/75-about.md). */
import { DetailList, DetailRow } from '@aina/ui'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { language } from '../../language'
import { useInstalled } from '../../state/install'
import { text } from '../../text'
import { useMediaQuery } from '../hooks'
import { CopyField } from '../share/parts'
import { bugReport, type ReportFacts } from './about-report'
import { Reading, Section, useReading } from './parts'

const repository = 'https://github.com/gnehs/Aina'

type Answer = Output<'about.read'>

/** What this browser says of itself, as it is now: it follows a window that is resized. */
function useBrowserFacts(): Omit<ReportFacts, 'version' | 'commit' | 'server'> {
  const [, setSize] = useState('')
  useEffect(() => {
    const resized = () => setSize(`${innerWidth}x${innerHeight}x${devicePixelRatio}`)
    window.addEventListener('resize', resized)
    return () => window.removeEventListener('resize', resized)
  }, [])
  return {
    userAgent: navigator.userAgent,
    viewport: { width: innerWidth, height: innerHeight },
    pixelRatio: devicePixelRatio,
    language,
    browserLanguage: navigator.language,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    dark: useMediaQuery('(prefers-color-scheme: dark)'),
    secure: window.isSecureContext,
    installed: useInstalled(),
  }
}

function Told({ about }: { about: Answer }) {
  const t = text.about
  const browser = useBrowserFacts()
  const { version, commit, server } = about
  return (
    <div className="about">
      <Section label={t.label}>
        <div className="about-brand">
          <img src="/icon.png" alt="" width={64} height={64} />
          <strong>Aina</strong>
        </div>
        <DetailList>
          <DetailRow label={t.version}>{version}</DetailRow>
          <DetailRow label={t.commit}>
            {commit ? (
              <a className="about-commit" href={`${repository}/commit/${commit}`} target="_blank" rel="noreferrer">
                {commit.slice(0, 9)}
              </a>
            ) : (
              t.noCommit
            )}
          </DetailRow>
        </DetailList>
      </Section>
      <Section title={t.debug} lead={t.debugLead}>
        <CopyField
          label={t.debug}
          value={bugReport({ version, commit, server, ...browser })}
          copyLabel={t.copy}
          multiline
          labelled
        />
        <p>
          <a href={`${repository}/issues/new`} target="_blank" rel="noreferrer">
            {t.report}
          </a>
        </p>
      </Section>
    </div>
  )
}

export default function About() {
  const [about, setAbout] = useState<Answer | null>(null)
  const read = useCallback(async () => setAbout(await api.call('about.read', {})), [])
  const reads = useReading(read)
  return about ? <Told about={about} /> : <Reading of={reads} />
}
