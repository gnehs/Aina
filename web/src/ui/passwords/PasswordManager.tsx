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
import { ItemForm } from './ItemForm'
import { type Item, type ItemValues, type Kind, kinds } from './item'

type Named = Output<'secrets.of_project'>['names'][number]
type Listing = { readonly secrets: readonly Item[]; readonly names: readonly Named[]; readonly manages: boolean }
const t = text.secrets
/** The names are written where the icon is, for the build to bring their drawings (web/icons.ts). */
const KindIcon = ({ kind }: { kind: Kind }) => (
  <AinaIcon
    name={
      kind === 'login'
        ? 'user-rounded'
        : kind === 'identity'
          ? 'user-id'
          : kind === 'custom'
            ? 'notes'
            : 'key-minimalistic'
    }
  />
)

/** The reader's own items, or those of a project. Whoever may not change them sees their names. */
export function PasswordManager({ of }: { of: Project | 'me' }) {
  const id = useId()
  const projectId = of === 'me' ? null : of.id
  const readOnly = of !== 'me' && isReadOnly(of)
  const [listing, setListing] = useState<Listing | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  /** `switched`: the focus is on the choice of kind, and stays there. */
  const [adding, setAdding] = useState<{ kind: Kind; switched: boolean } | null>(null)
  const [removing, setRemoving] = useState<Item | null>(null)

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
  const save = async (values: ItemValues) => {
    await (projectId
      ? api.call('secrets.save_project', { projectId, ...values })
      : api.call('secrets.save_mine', values))
    await saved(values.name)
  }
  const remove = async (s: Item) => {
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
                  <About item={s} />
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
                    <ItemForm kind={s.kind} item={s} onSave={save} onClose={() => setEditing(null)} />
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
          <ItemForm
            key={adding.kind}
            kind={adding.kind}
            item={null}
            focus={!adding.switched}
            onSave={save}
            onClose={() => setAdding(null)}
          />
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
        title={t.removeTitle(removing?.name ?? '')}
        body={t.removeBody[removing?.kind === 'key' ? 'key' : 'item']}
        confirm={t.remove}
        danger
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && void remove(removing)}
      />
    </section>
  )
}

/** What one item is, where it may be used and by whom, and what used it last. */
function About({ item: s }: { item: Item }) {
  const username = s.fields?.find((f) => f.role === 'username' && f.kind === 'text')?.value
  return (
    <span className="item-main">
      <span className="item-title">
        {s.name}
        <span className="badge muted">{t.kinds[s.kind]}</span>
        {s.fields ? null : <span className="badge danger">{t.unreadable}</span>}
      </span>
      {username ? <span className="item-meta">{t.account(username)}</span> : null}
      <span className="item-meta">{s.sites ? t.goesTo(s.sites) : t.anywhere}</span>
      <span className="item-meta">{s.agents ? t.agentsMay : t.agentsMayNot}</span>
      <Uses item={s} />
    </span>
  )
}

function Uses({ item }: { item: Item }) {
  const [last] = item.uses
  if (!last) return <span className="item-meta">{t.neverUsed}</span>
  return (
    <details className="item-meta">
      <summary>{t.lastUsed(last.by.name, relativeTime(last.at))}</summary>
      <ul className="secret-uses">
        {item.uses.map((u, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two uses may be alike in everything, and the list only grows at its start
          <li key={i}>{text.joins.details([absoluteTime(u.at), u.by.name, ...whatWasDone(u)])}</li>
        ))}
      </ul>
    </details>
  )
}

/** A field filled into a page, its text read, or a request that was sent for them. */
function whatWasDone({ method, host, fields, result }: Item['uses'][number]): string[] {
  const names = text.joins.list(fields)
  if (method === 'fill') return [t.used.fill(names, host), ...(result === 'ok' ? [] : [t.used.notFilled])]
  if (method === 'read') return [t.used.read(names)]
  return [`${method} ${host}`, ...(names ? [t.used.sent(names)] : []), /^\d+$/.test(result) ? result : t.didNotArrive]
}
