/** On the project's own page: what an app waits for this person to connect, one card each (docs/decisions/65). */
import './app.css'
import { Button } from '@aina/ui'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../../api/client'
import { can, isReadOnly, type Project, type TreeNode } from '../../../domain'
import { reportFailure } from '../../../state/feedback'
import { navigate, openProjectSettings, openSettings } from '../../../state/router'
import { text } from '../../../text'
import { NodeIcon } from '../../icons'
import { AgentAvatar, Ask } from '../../parts'
import { useAfterPasswords } from '../../passwords/useAfterPasswords'
import { hostOf, type Need, needsOf, recommended } from './connections-need'
import { called } from './Login'
import { Stale } from './Moved'
import { type AppStore, ahead, storeOf, useAppState } from './store'

const t = text.app.connect
const l = t.login

type Node = Pick<TreeNode, 'projectId' | 'id' | 'title' | 'kind' | 'icon'>

export function Needs({ node, project }: { node: Node; project: Project }) {
  const store = storeOf(node.projectId, node.id)
  const { connections } = useAppState(store)
  useEffect(() => ahead(node.projectId, node.id), [node.projectId, node.id])
  // What an item lacked may have been added in a password manager, which lies over this.
  useAfterPasswords(useCallback(() => void store.load().catch(reportFailure), [store]))
  const owner = can(project, 'owner') && !isReadOnly(project)
  return needsOf(connections, owner).map((need) => (
    <Card key={need.connection.name} need={need} node={node} store={store} owner={owner} />
  ))
}

function Card({ need, node, store, owner }: { need: Need; node: Node; store: AppStore; owner: boolean }) {
  const [busy, setBusy] = useState(false)
  const { connection: c, what, shared, stale } = need
  const { login } = c
  const host = hostOf(c.url)
  const offer = recommended(c)
  const about = t.called(host, c.name)

  /** Its own page, with the details at the connections. */
  const see = () => {
    store.openWith({ page: 'reach' })
    navigate({ name: 'node', projectId: store.projectId, nodeId: store.nodeId })
  }
  const fix = () =>
    offer?.item.in === 'project'
      ? openProjectSettings({ projectId: store.projectId, section: 'passwords' })
      : openSettings('secrets')
  const use = async () => {
    if (!offer) return
    setBusy(true)
    const input = { projectId: store.projectId, nodeId: store.nodeId, name: c.name, detail: c.detail }
    await api.call('apps.set_connection_login', { ...input, secretId: offer.item.id }).catch(reportFailure)
    await store.load()
    setBusy(false)
  }

  const words = stale
    ? what === 'key'
      ? t.changedPaste
      : l.changedChoose
    : what === 'key'
      ? (shared ? t.connectShared : t.connectYours)(host)
      : (shared ? l.connectShared : l.connectYours)(host)

  return (
    <Ask
      avatar={
        offer?.by ? (
          <AgentAvatar agent={offer.by} size={40} beside />
        ) : (
          <span className="app-need-icon">
            <NodeIcon kind={node.kind} icon={node.icon} size={22} />
          </span>
        )
      }
      title={
        offer?.by
          ? l.card.suggested(offer.by.name, node.title, offer.item.name, host)
          : (what === 'key' ? l.card.wantsKey : l.card.wantsLogin)(node.title, host)
      }
      actions={
        offer ? (
          <>
            {offer.lacks ? (
              <Button variant="primary" aria-label={text.joins.labelled(l.fill, about)} onClick={fix}>
                {l.fill}
              </Button>
            ) : (
              <Button variant="primary" disabled={busy} aria-label={text.joins.labelled(l.use, about)} onClick={use}>
                {l.use}
              </Button>
            )}
            <Button aria-label={text.joins.labelled(l.replace, about)} onClick={see}>
              {l.replace}
            </Button>
          </>
        ) : (
          <Button variant="primary" aria-label={text.joins.labelled(stale ? t.look : t.connect, about)} onClick={see}>
            {stale ? t.look : t.connect}
          </Button>
        )
      }
    >
      <div className="app-need" data-connection={c.name}>
        {stale && login ? (
          <Stale
            id={`${store.nodeId}-${c.name}-stale`}
            url={c.url}
            wasFor={login.wasFor}
            words={{ changed: l.changed, was: l.was, again: l.again(host), same: l.stale }}
          />
        ) : null}
        {offer && login ? (
          <>
            {offer.note ? <p className="app-asked-note">{text.joins.quoted(offer.note)}</p> : null}
            {offer.by ? null : <p>{l.card.byAina}</p>}
            <p className="app-need-item">
              <strong>{offer.item.name}</strong>
              <span>
                {text.joins.details(
                  [
                    text.secrets.kinds[offer.item.kind],
                    offer.item.username,
                    shared ? l.in[offer.item.in] : null,
                  ].filter((x) => x !== null),
                )}
              </span>
            </p>
            {offer.lacks?.site ? <p className="app-need-lacks">{l.card.noSite(offer.lacks.site)}</p> : null}
            {offer.lacks?.fields.length ? (
              <p className="app-need-lacks">{l.missing(text.joins.list(offer.lacks.fields.map(called)))}</p>
            ) : null}
            <p>{l.wants(text.joins.list(login.fields.map(called)))}</p>
            {/* What the one press does, said right where it is pressed. Not while there is nothing to press yet. */}
            {offer.lacks ? null : (
              <>
                <p>{l.consent[login.of](host)}</p>
                {owner && c.reach !== 'open' ? <p>{l.opensByChoosing[c.reach]}</p> : null}
              </>
            )}
          </>
        ) : (
          <p>{words}</p>
        )}
      </div>
    </Ask>
  )
}
