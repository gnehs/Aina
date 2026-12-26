import {
  AinaIcon,
  Badge,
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
  MenuSeparator,
} from '@aina/ui'
import '../../styles/sharing.css'
import { type ReactNode, useCallback, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { notify, reportFailure } from '../../state/feedback'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { absoluteTime, relativeTime } from '../format'
import { faceOf, PersonAvatar } from '../parts'
import { CopyField, usernameRule } from '../share/parts'
import { MoreMenu, Reading, Section, useReading } from './parts'

type Listing = Output<'admin.list_users'>
type User = Listing['users'][number]
/** A link that is shown this once. */
type Issued = { readonly url: string; readonly expiresAt: string }

const t = text.admin
const urlOf = (path: string) => new URL(path, location.origin).href

/** Invites and accounts. Never any project content. */
export function PeopleSettings() {
  const [listing, setListing] = useState<Listing | null>(null)
  const reading = useReading(useCallback(async () => setListing(await api.call('admin.list_users', {})), []))
  const reload = reading.again
  const run = async (work: () => Promise<string>) => {
    try {
      notify(await work(), { type: 'success' })
      await reload()
    } catch (error) {
      reportFailure(error)
    }
  }

  if (!listing) return <Reading of={reading} />
  const { invites, resetLinks } = listing
  return (
    <>
      <Section lead={t.usersLead} label={t.usersTitle} action={<Invite reload={reload} />}>
        <Users users={listing.users} reload={reload} />
      </Section>
      {invites.length ? (
        <Section title={t.pendingTitle}>
          <List label={t.pendingTitle}>
            {invites.map((i) => (
              <ListItem
                key={i.id}
                icon={<AinaIcon name="link-round" />}
                title={
                  <>
                    {t.pendingFor(i.username)} {i.isAdmin ? <Badge tone="accent">{t.isAdmin}</Badge> : null}{' '}
                    {i.expired ? <Badge>{t.expired}</Badge> : null}
                  </>
                }
                meta={t.pendingMeta(i.createdBy, absoluteTime(i.expiresAt))}
                actions={
                  <Revoke
                    of={t.pendingFor(i.username)}
                    onRevoke={() =>
                      void run(async () => {
                        await api.call('admin.revoke_invite', { inviteId: i.id })
                        return t.revoked
                      })
                    }
                  />
                }
              />
            ))}
          </List>
        </Section>
      ) : null}
      {resetLinks.length ? (
        <Section title={t.resetsTitle}>
          <List label={t.resetsTitle}>
            {resetLinks.map((l) => (
              <ListItem
                key={l.id}
                icon={<AinaIcon name="key-minimalistic" />}
                title={t.resetsFor(l.displayName)}
                meta={t.resetsMeta(l.createdBy, absoluteTime(l.expiresAt))}
                actions={
                  <Revoke
                    of={t.resetsFor(l.displayName)}
                    onRevoke={() =>
                      void run(async () => {
                        await api.call('admin.revoke_reset_link', { linkId: l.id })
                        return t.resetRevoked
                      })
                    }
                  />
                }
              />
            ))}
          </List>
        </Section>
      ) : null}
    </>
  )
}

function Revoke({ of, onRevoke }: { of: string; onRevoke: () => void }) {
  return (
    <Button variant="ghost" danger aria-label={t.revokeOf(of)} onClick={onRevoke}>
      {t.revoke}
    </Button>
  )
}

/** The link, ready to be sent. It is nowhere else once this is closed. */
function IssuedLink({ label, issued, children }: { label: string; issued: Issued; children?: ReactNode }) {
  return (
    <div className="issued-link">
      <CopyField label={label} value={issued.url} copyLabel={t.copy} />
      <p>{t.linkExpires(absoluteTime(issued.expiresAt))}</p>
      {children}
      <Inline end>
        <DialogClose variant="primary">{t.done}</DialogClose>
      </Inline>
    </div>
  )
}

function Invite({ reload }: { reload: () => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const [issued, setIssued] = useState<Issued | null>(null)
  const create = async (form: FormData) => {
    const username = String(form.get('invitee') ?? '').trim()
    try {
      const r = await api.call('admin.create_invite', {
        username: username || null,
        isAdmin: form.get('isAdmin') === 'on',
      })
      setIssued({ url: urlOf(r.path), expiresAt: r.expiresAt })
      await reload()
    } catch (error) {
      reportFailure(error)
    }
  }
  return (
    <>
      <Button onClick={() => setOpen(true)}>{t.invite}</Button>
      <Dialog
        title={issued ? t.inviteReadyTitle : t.inviteTitle}
        description={issued ? null : t.inviteLead}
        open={open}
        onOpenChange={setOpen}
        onClosed={() => setIssued(null)}
      >
        {issued ? (
          <IssuedLink label={t.inviteReady} issued={issued} />
        ) : (
          <Form onSubmit={create}>
            <Field label={t.inviteUsername} hint={t.inviteUsernameHint}>
              <Input
                // iCloud Passwords offers the reader's own logins in any field named “username”.
                name="invitee"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                {...usernameRule}
              />
            </Field>
            <Checkbox name="isAdmin" hint={t.inviteAdminHint}>
              {t.inviteAdmin}
            </Checkbox>
            <Inline end>
              <DialogClose>{text.agents.cancel}</DialogClose>
              <Button type="submit" variant="primary">
                {t.createInvite}
              </Button>
            </Inline>
          </Form>
        )}
      </Dialog>
    </>
  )
}

function Users({ users, reload }: { users: readonly User[]; reload: () => Promise<void> }) {
  const me = useWorkspace((s) => s.me)
  const [busy, setBusy] = useState(false)
  const [reset, setReset] = useState<(Issued & { readonly name: string }) | null>(null)
  const [resetOpen, setResetOpen] = useState(false)

  const run = async (work: () => Promise<string | null>) => {
    setBusy(true)
    try {
      const done = await work()
      if (done) notify(done, { type: 'success' })
      await reload()
    } catch (error) {
      reportFailure(error)
    } finally {
      setBusy(false)
    }
  }

  const issueReset = (u: User) =>
    run(async () => {
      const r = await api.call('admin.create_reset_link', { userId: u.id })
      setReset({ name: u.displayName, url: urlOf(r.path), expiresAt: r.expiresAt })
      setResetOpen(true)
      return null
    })
  const toggleAdmin = (u: User) =>
    run(async () => {
      await api.call('admin.set_admin', { userId: u.id, isAdmin: !u.isAdmin })
      return t.adminDone(u.displayName, !u.isAdmin)
    })
  const toggleDisabled = (u: User) =>
    run(async () => {
      await api.call('admin.set_disabled', { userId: u.id, disabled: !u.disabled })
      return u.disabled ? t.enabledDone(u.displayName) : t.disabledDone(u.displayName)
    })
  /** The identity service turned this account off and could turn it on again; from now on only an admin can. */
  const keepDisabled = (u: User) =>
    run(async () => {
      await api.call('admin.set_disabled', { userId: u.id, disabled: true })
      return t.keptDisabled(u.displayName)
    })

  return (
    <>
      <List label={t.usersTitle}>
        {users.map((u) => {
          const self = u.username === me?.username
          return (
            <ListItem
              key={u.id}
              icon={<PersonAvatar person={faceOf(u)} size={32} beside />}
              title={
                <>
                  {u.displayName} {self ? <Badge>{t.you}</Badge> : null}{' '}
                  {u.isAdmin ? <Badge tone="accent">{t.isAdmin}</Badge> : null}{' '}
                  {u.disabled ? (
                    <Badge tone="danger">{u.disabledBy === 'idp' ? t.disabledByIdp : t.disabled}</Badge>
                  ) : null}
                </>
              }
              meta={`${u.username} · ${t.methods(u.hasPassword, u.passkeys, u.sso)} · ${t.lastSeen(u.lastSeenAt ? relativeTime(u.lastSeenAt) : null)}`}
              actions={
                <MoreMenu label={text.settings.more(u.displayName)}>
                  {u.disabled ? null : (
                    <MenuItem disabled={busy} onSelect={() => void issueReset(u)}>
                      <AinaIcon name="key-minimalistic" />
                      {t.resetLink}
                    </MenuItem>
                  )}
                  <MenuItem disabled={busy} onSelect={() => void toggleAdmin(u)}>
                    <AinaIcon name="shield-check" />
                    {u.isAdmin ? t.removeAdmin : t.makeAdmin}
                  </MenuItem>
                  {u.disabledBy === 'idp' ? (
                    <MenuItem disabled={busy} onSelect={() => void keepDisabled(u)}>
                      <AinaIcon name="lock-keyhole" />
                      {t.keepDisabled}
                    </MenuItem>
                  ) : null}
                  {self ? null : (
                    <>
                      <MenuSeparator />
                      <MenuItem danger={!u.disabled} disabled={busy} onSelect={() => void toggleDisabled(u)}>
                        <AinaIcon name={u.disabled ? 'check' : 'forbidden-circle'} />
                        {u.disabled ? t.enable : t.disable}
                      </MenuItem>
                    </>
                  )}
                </MoreMenu>
              }
            />
          )
        })}
      </List>
      <Dialog title={reset ? t.resetReady(reset.name) : ''} open={resetOpen} onOpenChange={setResetOpen}>
        {reset ? (
          <IssuedLink label={t.resetLinkLabel} issued={reset}>
            <p>{t.resetHint}</p>
          </IssuedLink>
        ) : null}
      </Dialog>
    </>
  )
}
