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
import { GuardedDialog } from './GuardedDialog'
import { ItemForm } from './ItemForm'
import { type Item, type ItemValues, type Kind, kinds } from './item'

type Named = Output<'secrets.of_project'>['names'][number]
type Listing = { readonly secrets: readonly Item[]; readonly names: readonly Named[]; readonly manages: boolean }
const t = text.secrets
/** The dialog with a form: a new item of some kind, or a stored one. It stays filled while it closes. */
type Editor = { readonly nth: number; readonly open: boolean } & (
  | { readonly item: Item }
  /** `switched`: the focus is on the choice of kind, and stays there. */
  | { readonly item: null; readonly kind: Kind; readonly switched: boolean }
)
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

export const ProjectPasswords = ({ project }: { project: Project }) => <PasswordManager of={project} />

/** The reader's own items, or those of a project. Whoever may not change them sees their names. */
export function PasswordManager({ of }: { of: Project | 'me' }) {
  const id = useId()
  const projectId = of === 'me' ? null : of.id
  const readOnly = of !== 'me' && isReadOnly(of)
  const [listing, setListing] = useState<Listing | null>(null)
  const [editor, setEditor] = useState<Editor | null>(null)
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

  /** Each opening gets a form of its own, even one that comes before the last has finished closing. */
  const openEditor = (item: Item | null) =>
    setEditor((last) => {
      const opened = { nth: (last?.nth ?? 0) + 1, open: true }
      return item ? { ...opened, item } : { ...opened, item, kind: 'login', switched: false }
    })
  const closeEditor = () => setEditor((e) => e && { ...e, open: false })
  const save = async (values: ItemValues) => {
    await (projectId
      ? api.call('secrets.save_project', { projectId, ...values })
      : api.call('secrets.save_mine', values))
    notify(t.saved(values.name), { type: 'success' })
    closeEditor()
    await load()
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
  // In a project's settings the dialog's heading is over it, and says the same.
  const named = projectId ? { 'aria-label': t.title } : { 'aria-labelledby': `${id}-title` }
  const empty = !(manages ? secrets.length : names.length)
  return (
    <section className="secrets" {...named}>
      {/* A project's settings head the section themselves, and there the button stands alone. */}
      <div className="secrets-head">
        {projectId ? null : <h2 id={`${id}-title`}>{t.myTitle}</h2>}
        {changes ? (
          <Button small onClick={() => openEditor(null)}>
            <AinaIcon name="add" />
            {t.add}
          </Button>
        ) : null}
      </div>
      <p className="secrets-about">{!manages ? t.memberHint : projectId ? t.projectHint : t.myHint}</p>
      {readOnly ? <p className="secrets-about">{t.archived}</p> : null}
      {empty ? <p className="secrets-empty">{t.empty}</p> : null}
      {empty ? null : (
        <ul className="item-list" {...named}>
          {manages
            ? secrets.map((s) => (
                <li key={s.id} className="item" data-kind={s.kind}>
                  <KindIcon kind={s.kind} />
                  <About item={s} />
                  {changes ? (
                    <span className="item-actions">
                      <Button small variant="ghost" aria-label={t.editOf(s.name)} onClick={() => openEditor(s)}>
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
      <GuardedDialog
        title={editor?.item ? t.editOf(editor.item.name) : t.addTitle}
        open={changes && (editor?.open ?? false)}
        onClose={closeEditor}
        onClosed={() => setEditor(null)}
      >
        {(onDirty) =>
          editor ? (
            <div className="secret-dialog" key={editor.nth}>
              {editor.item ? null : (
                <SegmentedControl<Kind>
                  label={t.kindLabel}
                  options={kinds.map((k) => ({ value: k, label: t.kinds[k] }))}
                  value={editor.kind}
                  onChange={(kind) => setEditor({ ...editor, kind, switched: true })}
                />
              )}
              <ItemForm
                key={editor.item ? editor.item.id : editor.kind}
                kind={editor.item ? editor.item.kind : editor.kind}
                item={editor.item}
                focus={editor.item !== null || !editor.switched}
                onSave={save}
                onClose={closeEditor}
                onDirty={onDirty}
              />
            </div>
          ) : null
        }
      </GuardedDialog>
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
