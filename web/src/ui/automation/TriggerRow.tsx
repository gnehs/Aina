/** One automation as a line of a list: of its project (AutomationPage.tsx) or of its app (kinds/app/Automations.tsx). */
import { AinaIcon } from '@aina/ui'
import '../../styles/automation.css'
import type { ReactNode } from 'react'
import { api } from '../../api/client'
import type { Project } from '../../domain'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { dataAttrs } from '../dom'
import { absoluteTime, comingTime } from '../format'
import type { Act, Trigger } from './listing'
import { scheduleText } from './schedule'

const t = text.automation

export const whenOf = ({ source }: Trigger) =>
  source.kind === 'cron' ? scheduleText(source.cron, source.timezone) : t.sources.webhook

/** Its name, and for an agent whose it is. */
export function useWho() {
  const me = useWorkspace((s) => s.me?.id)
  return ({ name, owner }: Trigger['savedBy']): string =>
    owner ? text.history.agentOf(name, owner.id === me ? null : owner.name) : name
}

const whatOf = ({ action }: Trigger) =>
  action.kind === 'app' ? t.runsApp(action.title) : t.calls(action.method, URL.parse(action.url)?.host ?? action.url)

const pausedCodes: readonly string[] = ['paused', 'project_paused']
/** Someone has yet to say yes, or said no: nothing is broken. */
const askedCodes: readonly string[] = ['needs_site', 'app_shut_off']

/** What keeps it from running, or what went wrong the last time. That it is switched off, its switch says. */
export function Trouble({ trigger }: { trigger: Trigger }) {
  const { standing, lastRun } = trigger
  if (standing && pausedCodes.includes(standing.code)) return null
  const asked = standing !== null && askedCodes.includes(standing.code)
  const words = standing
    ? standing.message
    : lastRun?.state === 'failed' && lastRun.problem
      ? t.lastFailed(absoluteTime(lastRun.endedAt ?? lastRun.createdAt), lastRun.problem.message)
      : null
  if (words === null) return null
  return (
    <span className="automation-trouble" {...dataAttrs({ 'data-asked': asked })}>
      <AinaIcon name={asked ? 'clock-circle' : 'danger-circle'} />
      <span>{words}</span>
    </span>
  )
}

/** What it is, when it runs next, and whether it is on. The rest is where its name leads. */
export function TriggerRow({
  project,
  trigger,
  name,
  open = false,
  inApp = false,
  act,
  busy,
  readOnly,
}: {
  project: Project
  trigger: Trigger
  /** Its name as what is pressed, with the class `automation-name`: where it leads is the list's to say. */
  name: ReactNode
  open?: boolean
  /** In a list of one app's, where that it runs the app goes without saying. */
  inApp?: boolean
  act: Act
  busy: boolean
  readOnly: boolean
}) {
  const { source, standing, paused, savedBy } = trigger
  const who = useWho()
  const [next] = source.kind === 'cron' && !standing ? source.next : []
  return (
    <li className="automation-item" {...dataAttrs({ 'data-open': open, 'data-off': paused !== null })}>
      <AinaIcon name={source.kind === 'cron' ? 'alarm' : 'bolt'} />
      <span className="automation-words">
        {name}
        <span className="automation-what">
          {whenOf(trigger)}
          {inApp ? null : ` · ${whatOf(trigger)}`}
        </span>
        {savedBy.kind === 'agent' ? <span className="automation-what">{t.setBy(who(savedBy))}</span> : null}
        <Trouble trigger={trigger} />
      </span>
      {next ? <span className="automation-next">{t.next(comingTime(next))}</span> : null}
      <input
        type="checkbox"
        // biome-ignore lint/a11y/useAriaPropsForRole: a checkbox says itself whether it is checked
        role="switch"
        className="aina-switch"
        checked={paused === null}
        disabled={busy || readOnly}
        aria-label={t.enabledOf(trigger.name)}
        onChange={(e) => {
          const on = e.currentTarget.checked
          void act(
            () =>
              api.call('automation.set_paused', {
                projectId: project.id,
                triggerIds: [trigger.id],
                paused: !on,
              }),
            on ? t.resumed(trigger.name) : t.paused(trigger.name),
          )
        }}
      />
    </li>
  )
}
