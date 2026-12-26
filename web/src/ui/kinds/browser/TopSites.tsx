/** Under the search box of a new tab: the sites kept and the sites been to most. */
import { AinaIcon, Button, Dialog, DialogClose, Field, Inline, Input } from '@aina/ui'
import { noAutofill } from '@aina/ui/no-autofill'
import { isComposing } from '@ui-sdk/core'
import { Menu, MenuContent, MenuItem, MenuItemIcon, MenuTrigger } from '@ui-sdk/react/menu'
import { type FormEvent, useCallback, useEffect, useState } from 'react'
import type { Site, Sites } from '../../../../../server/src/browser/protocol'
import type { SiteChange } from '../../../../../server/src/core/browse-view'
import { api } from '../../../api/client'
import type { ProjectId } from '../../../domain'
import { reportFailure } from '../../../state/feedback'
import { text } from '../../../text'
import { useReading } from '../../settings/parts'
import { addressOf } from './address'
import { type Open, opening, SiteImage } from './History'
import { hostOf } from './shown-url'
import { onCleared } from './Wipe'

const t = text.browser.sites
/** As many as the server keeps of the person's own. */
const most = 8

type Props = {
  projectId: ProjectId
  /** Changes when something outside has changed what there is to show. */
  version: number
  onOpen: Open
  onHistory: () => void
}

export function TopSites({ projectId, version, onOpen, onHistory }: Props) {
  const [had, setHad] = useState<Sites | null>(null)
  const [adding, setAdding] = useState(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when `version` changes
  const read = useCallback(async () => setHad(await api.call('browser.sites', { projectId })), [projectId, version])
  const { again } = useReading(read)
  useEffect(() => onCleared(() => void again()), [again])
  const change = async (url: string, to: SiteChange) => {
    try {
      setHad(await api.call('browser.set_site', { projectId, url, to }))
    } catch (error) {
      reportFailure(error)
    }
  }
  if (!had) return null
  const full = had.sites.filter((s) => s.pinned).length >= most
  return (
    <div className="browser-places">
      <ul className="browser-tiles" aria-label={t.label}>
        {had.sites.map((s) => (
          <Tile key={s.url} projectId={projectId} site={s} full={full} onOpen={onOpen} onChange={change} />
        ))}
        {full ? null : (
          <li className="browser-tile">
            <button type="button" className="browser-tile-go" onClick={() => setAdding(true)}>
              <span className="browser-tile-icon">
                <AinaIcon name="add" />
              </span>
              <span className="browser-tile-name">{t.add}</span>
            </button>
          </li>
        )}
      </ul>
      {had.visited ? (
        <Button onClick={onHistory}>
          <AinaIcon name="history" />
          {text.browser.history.title}
        </Button>
      ) : null}
      <Dialog title={t.add} open={adding} onOpenChange={setAdding}>
        <AddSite
          onAdd={(url) => {
            setAdding(false)
            void change(url, 'pin')
          }}
        />
      </Dialog>
    </div>
  )
}

function Tile({
  projectId,
  site,
  full,
  onOpen,
  onChange,
}: {
  projectId: ProjectId
  site: Site
  full: boolean
  onOpen: Open
  onChange: (url: string, to: SiteChange) => void
}) {
  const [menu, setMenu] = useState(false)
  const name = site.title || hostOf(site.url)
  return (
    <li
      className="browser-tile"
      onContextMenu={(e) => {
        e.preventDefault()
        setMenu(true)
      }}
    >
      <button type="button" className="browser-tile-go" title={name} {...opening(site.url, onOpen)}>
        <span className="browser-tile-icon">
          <SiteImage projectId={projectId} icon={site.icon} />
        </span>
        <span className="browser-tile-name">{name}</span>
      </button>
      <Menu open={menu} onOpenChange={setMenu}>
        <MenuTrigger className="aina-icon-button browser-tile-more" aria-label={t.options(name)}>
          <AinaIcon name="menu-dots" width={16} height={16} />
        </MenuTrigger>
        <MenuContent className="aina-menu" align="end" sideOffset={4} aria-label={t.options(name)}>
          {site.pinned ? (
            <MenuItem value="unpin" className="aina-menu-item" onSelect={() => onChange(site.url, 'unpin')}>
              <MenuItemIcon className="aina-menu-icon">
                <AinaIcon name="pin-off" />
              </MenuItemIcon>
              {t.unpin}
            </MenuItem>
          ) : (
            <MenuItem value="pin" className="aina-menu-item" disabled={full} onSelect={() => onChange(site.url, 'pin')}>
              <MenuItemIcon className="aina-menu-icon">
                <AinaIcon name="pin" />
              </MenuItemIcon>
              {t.pin}
            </MenuItem>
          )}
          <MenuItem value="remove" className="aina-menu-item" onSelect={() => onChange(site.url, 'remove')}>
            <MenuItemIcon className="aina-menu-icon">
              <AinaIcon name="trash-bin-minimalistic" />
            </MenuItemIcon>
            {t.remove}
          </MenuItem>
        </MenuContent>
      </Menu>
    </li>
  )
}

function AddSite({ onAdd }: { onAdd: (url: string) => void }) {
  const [typed, setTyped] = useState('')
  const [wrong, setWrong] = useState(false)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const url = addressOf(typed)
    if (url === null) setWrong(true)
    else onAdd(url)
  }
  return (
    <form className="browser-add-site" onSubmit={submit} noValidate>
      <Field label={t.address} error={wrong ? t.invalid : undefined}>
        <Input
          type="text"
          inputMode="url"
          autoCapitalize="off"
          {...noAutofill}
          autoCorrect="off"
          spellCheck={false}
          value={typed}
          onChange={(e) => {
            setTyped(e.currentTarget.value)
            setWrong(false)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && isComposing(e)) e.preventDefault()
          }}
        />
      </Field>
      <Inline end>
        <DialogClose>{text.share.cancel}</DialogClose>
        <Button type="submit" variant="primary">
          {t.confirm}
        </Button>
      </Inline>
    </form>
  )
}
