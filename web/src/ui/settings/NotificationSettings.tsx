import { AinaIcon, Badge, Button, List, ListItem } from '@aina/ui'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { notify, reportFailure } from '../../state/feedback'
import { useInstalled } from '../../state/install'
import { type Cannot, subscription, turnOffHere, turnOn, whyNot } from '../../state/push'
import { text } from '../../text'
import { relativeTime } from '../format'
import { SwitchRow } from '../parts'
import { Reading, Section, useReading } from './parts'

const t = text.push

type Push = Output<'account.push_settings'>
type Device = Push['devices'][number]

const phones = /iPhone|iPad|Android/

export default function NotificationSettings() {
  const [push, setPush] = useState<Push | null>(null)
  /** Whether this browser holds a subscription. With one the server also has for this login, it is on. */
  const [held, setHeld] = useState(false)
  const [busy, setBusy] = useState(false)
  // Read again after a press, for the permission may have changed with it.
  const [, asked] = useState(0)
  const installed = useInstalled()
  const read = useCallback(async () => {
    const [settings, mine] = await Promise.all([api.call('account.push_settings', {}), subscription()])
    setPush(settings)
    setHeld(mine !== null)
  }, [])
  const reading = useReading(read)
  // A delivery or a failure shows up without reloading.
  useEffect(() => {
    const again = () => void (document.visibilityState === 'visible' && read().catch(() => {}))
    document.addEventListener('visibilitychange', again)
    return () => document.removeEventListener('visibilitychange', again)
  }, [read])

  if (push === null) return <Reading of={reading} />
  const { publicKey } = push
  const cannot: Cannot | null = publicKey === null ? 'noHttps' : whyNot(installed)
  const here = push.devices.find((d) => d.current)
  const on = held && here !== undefined && cannot === null

  const during = async (work: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await work()
      await read()
    } catch (error) {
      // The browser's own refusals have no words for a person.
      if (error instanceof DOMException) notify(t.failed, { type: 'error' })
      else reportFailure(error)
    } finally {
      setBusy(false)
    }
  }
  const set = (to: boolean) =>
    during(async () => {
      if (to) {
        if (publicKey !== null) await turnOn(publicKey)
        asked((n) => n + 1)
        return
      }
      if (here) await api.call('account.push_remove', { deviceId: here.id })
      await turnOffHere()
    })
  const remove = (d: Device) =>
    during(async () => {
      await api.call('account.push_remove', { deviceId: d.id })
      if (d.current) await turnOffHere()
      notify(t.removed(d.name), { type: 'success' })
    })
  const test = (d: Device) =>
    during(async () => {
      const { problem } = await api.call('account.push_test', { deviceId: d.id })
      if (problem === null) notify(t.tested, { type: 'success' })
      else notify(problem === 'gone' ? t.gone : t.problem[problem], { type: 'error' })
    })

  return (
    <>
      <Section label={t.thisDevice} lead={t.lead}>
        <SwitchRow
          title={t.thisDevice}
          hint={t.thisDeviceHint}
          checked={on}
          disabled={busy || cannot !== null}
          onChange={set}
        />
        {cannot === null ? null : (
          <div className="aina-notice" data-tone="neutral">
            <p>{t.cannot[cannot]}</p>
          </div>
        )}
      </Section>
      <Section title={t.kinds}>
        {Object.entries(t.kind).map(([kind, name]) => (
          <SwitchRow
            key={kind}
            title={name}
            checked={!push.off.includes(kind as keyof typeof t.kind)}
            onChange={(to) =>
              during(() => api.call('account.push_set_kind', { kind: kind as keyof typeof t.kind, on: to }))
            }
          />
        ))}
      </Section>
      <Section title={t.devices} lead={t.privacy}>
        {push.devices.length === 0 ? (
          <p className="settings-none">{t.noDevices}</p>
        ) : (
          <List label={t.devices}>
            {push.devices.map((d) => (
              <ListItem
                key={d.id}
                icon={phones.test(d.name) ? <AinaIcon name="i-phone" /> : <AinaIcon name="monitor" />}
                title={
                  <>
                    {d.name} {d.current ? <Badge tone="accent">{t.current}</Badge> : null}
                  </>
                }
                meta={d.problem ? t.problem[d.problem] : d.sentAt ? t.lastSent(relativeTime(d.sentAt)) : t.neverSent}
                actions={
                  <>
                    <Button variant="ghost" aria-label={t.testOn(d.name)} disabled={busy} onClick={() => void test(d)}>
                      {t.test}
                    </Button>
                    <Button
                      variant="ghost"
                      aria-label={t.removeNamed(d.name)}
                      disabled={busy}
                      onClick={() => void remove(d)}
                    >
                      {t.remove}
                    </Button>
                  </>
                }
              />
            ))}
          </List>
        )}
      </Section>
    </>
  )
}
