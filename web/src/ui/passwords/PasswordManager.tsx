import { AinaIcon, Button, Loading, SegmentedControl } from '@aina/ui'
import '../../styles/auth.css'
import '../../styles/passwords.css'
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { api } from '../../api/client'
import type { Output } from '../../api/contract'
import { can, inSidebarOrder, isReadOnly, type Project, type ProjectId } from '../../domain'
import { notify, reportFailure } from '../../state/feedback'
import { useWorkspace } from '../../state/workspace'
import { text } from '../../text'
import { absoluteTime, relativeTime } from '../format'
import { GuardedDialog } from '../GuardedDialog'
import { ProjectIcon } from '../icons'
import { Confirm } from '../share/parts'
import { ItemForm } from './ItemForm'
import { type Item, type ItemValues, type Kind, kinds } from './item'
import { type Chosen, ProjectChoice } from './ProjectChoice'

type Named = Output<'secrets.of_project'>['names'][number]
/** Items kept in one place. `of`: the project, or null for the reader's own. */
type Group = { readonly of: ProjectId | null; readonly items: readonly Item[] }
/** `names`: all there is for whoever may not change them. */
type Listing = { readonly groups: readonly Group[]; readonly names: readonly Named[] | null }
/** A stored item and where it is kept. */
type Kept = { readonly item: Item; readonly of: ProjectId | null }
const t = text.secrets
/** The dialog with a form: a new item of some kind, or a stored one. It stays filled while it closes. */
type Editor = { readonly nth: number; readonly open: boolean } & (
  | Kept
  /** `switched`: the focus is on the choice of kind, and stays there. */
  | { readonly item: null; readonly kind: Kind; readonly switched: boolean; readonly chosen: Chosen }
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

/**
 * The reader's own items with those of every project they own, or those of one project alone. Whoever may not
 * change them sees their names.
 */
export function PasswordManager({ of }: { of: Project | 'me' }) {
  const id = useId()
  const projectId = of === 'me' ? null : of.id
  const [listing, setListing] = useState<Listing | null>(null)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [removing, setRemoving] = useState<Kept | null>(null)
  const all = useWorkspace((s) => s.projects)
  const sections = useWorkspace((s) => s.sections)
  const owned = useMemo(() => inSidebarOrder(all, sections).filter((p) => can(p, 'owner')), [all, sections])
  const givable = projectId ? [] : owned.filter((p) => !isReadOnly(p))

  const load = useCallback(async () => {
    if (!projectId) {
      const { mine, projects } = await api.call('secrets.all', {})
      const theirs = projects.map((p) => ({ of: p.projectId, items: p.secrets }))
      return setListing({ groups: [{ of: null, items: mine }, ...theirs], names: null })
    }
    const { secrets, names, manages } = await api.call('secrets.of_project', { projectId })
    setListing({ groups: [{ of: projectId, items: secrets }], names: manages ? null : names })
  }, [projectId])
  useEffect(() => {
    const start = () => void load().catch((error) => reportFailure(error, start))
    start()
  }, [load])

  /** Each opening gets a form of its own, even one that comes before the last has finished closing. */
  const openEditor = (kept: Kept | null) =>
    setEditor((last) => {
      const opened = { nth: (last?.nth ?? 0) + 1, open: true }
      return kept ? { ...opened, ...kept } : { ...opened, item: null, kind: 'login', switched: false, chosen: null }
    })
  const closeEditor = () => setEditor((e) => e && { ...e, open: false })
  const save = async (values: ItemValues) => {
    if (editor && !editor.item && editor.chosen) {
      await api.call('secrets.save_to_projects', { projectIds: [...editor.chosen], ...values })
    } else {
      const at = editor?.item ? editor.of : projectId
      await (at
        ? api.call('secrets.save_project', { projectId: at, ...values })
        : api.call('secrets.save_mine', values))
    }
    notify(t.saved(values.name), { type: 'success' })
    closeEditor()
    await load()
  }
  const remove = async ({ item, of: at }: Kept) => {
    setRemoving(null)
    try {
      await (at
        ? api.call('secrets.delete_project', { projectId: at, secretId: item.id })
        : api.call('secrets.delete_mine', { secretId: item.id }))
      notify(t.removed(item.name), { type: 'success' })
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
  const { groups, names } = listing
  const readOnly = of !== 'me' && isReadOnly(of)
  const adds = !names && !readOnly
  const itemsOf = (at: ProjectId | null) => groups.find((g) => g.of === at)?.items ?? []
  const list = (
    at: ProjectId | null,
    changes: boolean,
    named: { 'aria-label': string } | { 'aria-labelledby': string },
  ) => (
    <ul className="item-list" {...named}>
      {itemsOf(at).map((s) => (
        <li key={s.id} className="item" data-kind={s.kind}>
          <KindIcon kind={s.kind} />
          <About item={s} />
          {changes ? (
            <span className="item-actions">
              <Button
                small
                variant="ghost"
                aria-label={t.editOf(s.name)}
                onClick={() => openEditor({ item: s, of: at })}
              >
                {t.edit}
              </Button>
              <Button
                small
                variant="ghost"
                danger
                aria-label={t.removeOf(s.name)}
                onClick={() => setRemoving({ item: s, of: at })}
              >
                {t.remove}
              </Button>
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  )
  const nothing = <p className="secrets-empty">{t.empty}</p>
  return (
    // The dialog this is in heads it with the same words, and there the button stands alone.
    <section className="secrets" aria-label={t.title}>
      <div className="secrets-head">
        {adds ? (
          <Button small onClick={() => openEditor(null)}>
            <AinaIcon name="add" />
            {t.add}
          </Button>
        ) : null}
      </div>
      <p className="secrets-about">{names ? t.memberHint : projectId ? t.projectHint : t.myHint}</p>
      {readOnly ? <p className="secrets-about">{t.archived}</p> : null}
      {names ? (
        names.length ? (
          <ul className="item-list" aria-label={t.title}>
            {names.map((s) => (
              <li key={s.id} className="item" data-kind={s.kind}>
                <KindIcon kind={s.kind} />
                <span className="item-title">
                  {s.name}
                  <span className="badge muted">{t.kinds[s.kind]}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          nothing
        )
      ) : projectId ? (
        itemsOf(projectId).length ? (
          list(projectId, adds, { 'aria-label': t.title })
        ) : (
          nothing
        )
      ) : (
        <>
          <section className="secrets-group" aria-labelledby={`${id}-mine`}>
            <h3 id={`${id}-mine`}>{t.myTitle}</h3>
            {itemsOf(null).length ? list(null, true, { 'aria-labelledby': `${id}-mine` }) : nothing}
          </section>
          {owned
            .filter((p) => itemsOf(p.id).length)
            .map((p) => (
              <section key={p.id} className="secrets-group" aria-labelledby={`${id}-${p.id}`}>
                <h3>
                  <ProjectIcon project={p} size={18} />
                  <span id={`${id}-${p.id}`}>{p.name}</span>
                  {isReadOnly(p) ? <span className="badge muted">{text.sidebar.retired}</span> : null}
                </h3>
                {list(p.id, !isReadOnly(p), { 'aria-labelledby': `${id}-${p.id}` })}
              </section>
            ))}
        </>
      )}
      <GuardedDialog
        title={editor?.item ? t.editOf(editor.item.name) : t.addTitle}
        open={adds && (editor?.open ?? false)}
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
                chosen={!editor.item && editor.chosen !== null}
                first={
                  editor.item || !givable.length ? null : (
                    <ProjectChoice
                      projects={givable}
                      chosen={editor.chosen}
                      onChange={(chosen) => setEditor({ ...editor, chosen })}
                    />
                  )
                }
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
        title={t.removeTitle(removing?.item.name ?? '')}
        body={t.removeBody[removing?.item.kind === 'key' ? 'key' : 'item']}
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
