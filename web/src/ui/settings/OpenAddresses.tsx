import {
  AinaIcon,
  Button,
  Checkbox,
  Dialog,
  DialogClose,
  Field,
  Form,
  Inline,
  Input,
  List,
  ListItem,
  MenuItem,
  Notice,
} from '@aina/ui'
import { useCallback, useId, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { notify, reportFailure } from '../../state/feedback'
import { text } from '../../text'
import { absoluteTime } from '../format'
import { MoreMenu, Reading, Section, useReading } from './parts'

type Address = Output<'admin.list_open_addresses'>['addresses'][number]
const uses = ['browser', 'terminal', 'automation'] as const
type Use = Pick<Address, (typeof uses)[number]>
const t = text.admin.addresses

/** Splits on anything people put between numbers. null when a part is not a port. */
function readPorts(raw: string): number[] | null {
  const parts = raw.split(/[\s,，、;；]+/).filter(Boolean)
  const ports = parts.map(Number)
  return ports.every((p) => Number.isInteger(p) && p >= 1 && p <= 65535) ? ports : null
}

/** Addresses inside the network that agents may reach. Nothing is listed until an admin adds it. */
export function OpenAddresses() {
  const [addresses, setAddresses] = useState<readonly Address[] | null>(null)
  const [busy, setBusy] = useState(false)
  /** The one whose use is being changed, or a new one. */
  const [editing, setEditing] = useState<Address | 'new' | null>(null)
  const reading = useReading(
    useCallback(async () => setAddresses((await api.call('admin.list_open_addresses', {})).addresses), []),
  )

  const change = async (ask: Promise<{ addresses: Address[] }>, done: string) => {
    setBusy(true)
    try {
      setAddresses((await ask).addresses)
      notify(done, { type: 'success' })
      setEditing(null)
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section title={t.title} lead={t.lead} action={<Button onClick={() => setEditing('new')}>{t.add}</Button>}>
      {addresses === null ? (
        <Reading of={reading} />
      ) : addresses.length === 0 ? (
        <p className="settings-none">{t.empty}</p>
      ) : (
        <List label={t.title}>
          {addresses.map((a) => (
            <ListItem
              key={a.id}
              icon={<AinaIcon name="server" />}
              title={
                <>
                  {a.host} <span className="setting-what">{t.portsOf(a.ports)}</span>
                </>
              }
              meta={`${t.usedByList(uses.filter((u) => a[u]).map((u) => t.uses[u]))} · ${t.meta(a.addedBy, absoluteTime(a.at))}`}
              actions={
                <MoreMenu label={text.settings.more(a.host)}>
                  <MenuItem onSelect={() => setEditing(a)}>
                    <AinaIcon name="pen" />
                    {t.changeUse}
                  </MenuItem>
                  <MenuItem
                    danger
                    disabled={busy}
                    onSelect={() => void change(api.call('admin.close_address', { addressId: a.id }), t.closed)}
                  >
                    <AinaIcon name="close" />
                    {t.close}
                  </MenuItem>
                </MoreMenu>
              }
            />
          ))}
        </List>
      )}
      <Dialog
        title={editing === 'new' || editing === null ? t.addTitle : t.changeUseOf(editing.host)}
        open={editing !== null}
        onOpenChange={(open) => (open ? undefined : setEditing(null))}
      >
        {editing ? <AddressForm of={editing} change={change} /> : null}
      </Dialog>
    </Section>
  )
}

function AddressForm({
  of,
  change,
}: {
  of: Address | 'new'
  change: (ask: Promise<{ addresses: Address[] }>, done: string) => Promise<void>
}) {
  const id = useId()
  const [portsWrong, setPortsWrong] = useState(false)
  const [useMissing, setUseMissing] = useState(false)

  const submit = (form: FormData, formEl: HTMLFormElement) => {
    const ports = readPorts(String(form.get('ports') ?? ''))
    setPortsWrong(ports === null)
    if (ports === null) {
      formEl.querySelector<HTMLInputElement>('[name=ports]')?.focus()
      return
    }
    const on = (u: keyof Use) => form.get(u) === 'on'
    const use: Use = { browser: on('browser'), terminal: on('terminal'), automation: on('automation') }
    const missing = !uses.some((u) => use[u])
    setUseMissing(missing)
    if (missing) {
      formEl.querySelector<HTMLInputElement>('[name=browser]')?.focus()
      return
    }
    return of === 'new'
      ? change(api.call('admin.open_address', { host: String(form.get('host') ?? ''), ports, ...use }), t.opened)
      : change(api.call('admin.set_address_use', { addressId: of.id, ...use }), text.admin.saved)
  }

  return (
    <Form onSubmit={submit} aria-label={t.title}>
      {of === 'new' ? (
        <>
          <Field label={t.host} hint={t.hostHint}>
            <Input
              name="host"
              required
              maxLength={255}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          </Field>
          <Field label={t.ports} hint={t.portsHint} error={portsWrong ? t.portsWrong : null}>
            <Input name="ports" autoComplete="off" onChange={() => setPortsWrong(false)} />
          </Field>
        </>
      ) : null}
      <fieldset className="setting-checks" aria-describedby={`${id}-warning ${id}-missing`}>
        <legend className="aina-label">{t.usedBy}</legend>
        {uses.map((use) => (
          <Checkbox
            key={use}
            name={use}
            defaultChecked={of !== 'new' && of[use]}
            hint={t.reach[use]}
            onChange={() => setUseMissing(false)}
          >
            {t.uses[use]}
          </Checkbox>
        ))}
        <p className="aina-error" id={`${id}-missing`} role="alert">
          {useMissing ? t.usedByWrong : null}
        </p>
      </fieldset>
      <div id={`${id}-warning`}>
        <Notice tone="warning">{t.warning}</Notice>
      </div>
      <Inline end>
        <DialogClose>{text.agents.cancel}</DialogClose>
        <Button type="submit" variant="primary">
          {of === 'new' ? t.open : text.agents.save}
        </Button>
      </Inline>
    </Form>
  )
}
