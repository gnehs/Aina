import { AinaIcon, Button, Loading, SegmentedControl } from '@aina/ui'
import '../../styles/auth.css'
import '../../styles/passwords.css'
import { useCallback, useEffect, useId, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { isReadOnly, type Project } from '../../domain'
import { notify, reportFailure } from '../../state/feedback'
import { text } from '../../text'
import { absoluteTime, relativeTime } from '../format'
import { Confirm } from '../share/parts'
import { KeyForm, type KeyValues } from './KeyForm'
import { LoginForm, type LoginValues } from './LoginForm'

type Secret = Output<'secrets.mine'>['secrets'][number]
type Kind = Secret['kind']
type Named = Output<'secrets.of_project'>['names'][number]
type Listing = { readonly secrets: readonly Secret[]; readonly names: readonly Named[]; readonly manages: boolean }
const t = text.secrets
const kinds = ['login', 'key'] as const
/** The names are written where the icon is, for the build to bring their drawings (web/icons.ts). */
const KindIcon = ({ kind }: { kind: Kind }) => (
  <AinaIcon name={kind === 'login' ? 'user-rounded' : 'key-minimalistic'} />
)

/** The reader's own logins and keys, or those of a project. Whoever may not change them sees their names. */
export function PasswordManager({ of }: { of: Project | 'me' }) {
  const id = useId()
  const projectId = of === 'me' ? null : of.id
  const readOnly = of !== 'me' && isReadOnly(of)
  const [listing, setListing] = useState<Listing | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  /** `switched`: the focus is on the choice of kind, and stays there. */
  const [adding, setAdding] = useState<{ kind: Kind; switched: boolean } | null>(null)
  const [removing, setRemoving] = useState<Secret | null>(null)

  const load = useCallback(async () => {
    if (!projectId) {
      const { secrets } = await api.call('secrets.mine', {})
      return setListing({ secrets, names: [], manages: true })
    }
    setListing(await api.call('secrets.of_project', { projectId }))
  }, [projectId])
  useEffect(() => {
    const start = () => void load().catch((error) => reportFailure(error, start))
    start()
  }, [load])

  const saved = async (name: string) => {
    notify(t.saved(name), { type: 'success' })
    setEditing(null)
    setAdding(null)
    await load()
  }
  const saveLogin = async (values: LoginValues) => {
    await (projectId
      ? api.call('secrets.save_project_login', { projectId, ...values })
      : api.call('secrets.save_my_login', values))
    await saved(values.name)
  }
  const saveKey = async (values: KeyValues) => {
    await (projectId
      ? api.call('secrets.save_project', { projectId, ...values })
      : api.call('secrets.save_mine', values))
    await saved(values.name)
  }
  const remove = async (s: Secret) => {
    setRemoving(null)
    try {
      await (projectId
        ? api.call('secrets.delete_project', { projectId, secretId: s.id })
        : api.call('secrets.delete_mine', { secretId: s.id }))
      notify(t.removed(s.name), { type: 'success' })
      await load()
    } catch (error) {
      reportFailure(error)
    }
  }

  if (!listing) {
    return (
      <Loading of="list" count={3}>
        {text.main.loading}
      </Loading>
    )
  }
  const { secrets, names, manages } = listing
  const changes = manages && !readOnly
  // A project's page is headed by its own title.
  const titleId = projectId ? 'page-title' : `${id}-title`
  const empty = !(manages ? secrets.length : names.length)
  return (
    <section className="secrets" aria-labelledby={titleId}>
      {projectId ? null : <h2 id={titleId}>{t.myTitle}</h2>}
      <p className="secrets-about">{!manages ? t.memberHint : projectId ? t.projectHint : t.myHint}</p>
      {readOnly ? <p className="secrets-about">{t.archived}</p> : null}
      {empty ? <p className="secrets-empty">{t.empty}</p> : null}
      {empty ? null : (
        <ul className="item-list" aria-labelledby={titleId}>
          {manages
            ? secrets.map((s) => (
                <li key={s.id} className="item" data-kind={s.kind}>
                  <KindIcon kind={s.kind} />
                  <span className="item-main">
                    <span className="item-title">
                      {s.name}
                      <span className="badge muted">{t.kinds[s.kind]}</span>
                      {s.readable ? null : <span className="badge danger">{t.unreadable}</span>}
                    </span>
                    {s.kind === 'login' && s.username !== null ? (
                      <span className="item-meta">{t.account(s.username)}</span>
                    ) : null}
                    <span className="item-meta">{t.goesTo(s.sites)}</span>
                    <Uses secret={s} />
                  </span>
                  {changes ? (
                    <span className="item-actions">
                      <Button
                        small
                        variant="ghost"
                        aria-label={t.editOf(s.name)}
                        onClick={() => {
                          setAdding(null)
                          setEditing(s.id)
                        }}
                      >
                        {t.edit}
                      </Button>
                      <Button
                        small
                        variant="ghost"
                        danger
                        aria-label={t.removeOf(s.name)}
                        onClick={() => setRemoving(s)}
                      >
                        {t.remove}
                      </Button>
                    </span>
                  ) : null}
                  {changes && editing === s.id ? (
                    s.kind === 'login' ? (
                      <LoginForm secret={s} onSave={saveLogin} onClose={() => setEditing(null)} />
                    ) : (
                      <KeyForm secret={s} onSave={saveKey} onClose={() => setEditing(null)} />
                    )
                  ) : null}
                </li>
              ))
            : names.map((s) => (
                <li key={s.id} className="item" data-kind={s.kind}>
                  <KindIcon kind={s.kind} />
                  <span className="item-title">
                    {s.name}
                    <span className="badge muted">{t.kinds[s.kind]}</span>
                  </span>
                </li>
              ))}
        </ul>
      )}
      {!changes ? null : adding ? (
        <div className="secret-new">
          <SegmentedControl<Kind>
            label={t.kindLabel}
            options={kinds.map((k) => ({ value: k, label: t.kinds[k] }))}
            value={adding.kind}
            onChange={(kind) => setAdding({ kind, switched: true })}
          />
          {adding.kind === 'login' ? (
            <LoginForm secret={null} focus={!adding.switched} onSave={saveLogin} onClose={() => setAdding(null)} />
          ) : (
            <KeyForm secret={null} focus={!adding.switched} onSave={saveKey} onClose={() => setAdding(null)} />
          )}
        </div>
      ) : (
        <div className="form-actions">
          <Button
            small
            onClick={() => {
              setEditing(null)
              setAdding({ kind: 'login', switched: false })
            }}
          >
            {t.add}
          </Button>
        </div>
      )}
      <Confirm
        open={removing !== null}
        title={t.removeTitle[removing?.kind ?? 'key'](removing?.name ?? '')}
        body={t.removeBody[removing?.kind ?? 'key']}
        confirm={t.remove}
        danger
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && void remove(removing)}
      />
    </section>
  )
}

function Uses({ secret }: { secret: Secret }) {
  const [last] = secret.uses
  if (!last) return <span className="item-meta">{t.neverUsed}</span>
  return (
    <details className="item-meta">
      <summary>{t.lastUsed(last.by.name, relativeTime(last.at))}</summary>
      <ul className="secret-uses">
        {secret.uses.map((u, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two uses may be alike in everything, and the list only grows at its start
          <li key={i}>
            {absoluteTime(u.at)} · {u.by.name} · {u.method} {u.host} ·{' '}
            {/^\d+$/.test(u.result) ? u.result : t.didNotArrive}
          </li>
        ))}
      </ul>
    </details>
  )
}
