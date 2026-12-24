import './thumb.css'
import { AinaIcon } from '@aina/ui'
import { type CSSProperties, useEffect, useRef, useState } from 'react'
import { can, type TreeNode } from '../../../domain'
import { useWorkspace } from '../../../state/workspace'
import { text } from '../../../text'
import { NodeIcon } from '../../icons'
import { SiteIcon } from '../../kinds/browser/SiteIcon'
import {
  forgetMoving,
  isMoving,
  type Look,
  lookKept,
  movingKept,
  readApp,
  readAppPicture,
  readLook,
  readMoving,
} from './read'

/** A little before it is scrolled to. */
const NEAR = '160px'

/**
 * The inside of a page's frame: its real content in small, read once the frame is on the screen, and its icon
 * until then and whenever there is nothing to read. Only for the eye: the link around it says what it is.
 */
export default function Thumb({ node, stamp }: { node: TreeNode; stamp: string }) {
  const frame = useRef<HTMLDivElement>(null)
  const project = useWorkspace((s) => s.projects.find((p) => p.id === node.projectId))
  const guest = useWorkspace((s) => s.guest)
  const moving = isMoving(node.kind)
  const isApp = node.kind === 'app'
  // What a terminal wrote is for developers. Someone with a view link has neither of the two.
  const may = !moving || (!guest && !!project && can(project, node.kind === 'terminal' ? 'develop' : 'view'))
  const [look, setLook] = useState<Look | null>(() =>
    moving || isApp ? (may && !guest ? movingKept(node) : null) : lookKept(node),
  )
  /** Counts the returns to this page from elsewhere. */
  const [back, setBack] = useState(0)
  const [state, setState] = useState<string | null>(null)
  const [seen, setSeen] = useState(false)

  useEffect(() => {
    if (!frame.current) return
    const watch = new IntersectionObserver(([e]) => e?.isIntersecting && setSeen(true), { rootMargin: NEAR })
    watch.observe(frame.current)
    return () => watch.disconnect()
  }, [])

  useEffect(() => {
    if (!moving && !isApp) return
    const look = () => document.visibilityState === 'visible' && setBack((n) => n + 1)
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [moving, isApp])

  // biome-ignore lint/correctness/useExhaustiveDependencies: the node is read again when the project moved on, not when its object did
  useEffect(() => {
    if (!may) {
      forgetMoving(node)
      setLook(null)
    }
    if (!seen || !may || node.pending) return
    let live = true
    if (moving) void readMoving(node, () => live).then((next) => live && setLook(next))
    else if (isApp)
      void readApp(node, stamp).then((app) => {
        if (!live || !app) return
        const { notLive, takenDown } = text.app.standing
        setState(app.live ? text.app.live : app.versions.some((v) => v.published) ? takenDown : notLive)
        // Only what is live is ever run for a picture, and someone with a view link gets none.
        if (app.live && !guest) return readAppPicture(node, () => live, setLook)
        forgetMoving(node)
        setLook(null)
      })
    else void readLook(node, stamp, () => live).then((next) => live && setLook(next))
    return () => {
      live = false
    }
  }, [seen, may, back, node.id, node.pending, stamp])

  return (
    <div ref={frame} className="thumb-inside">
      {look ? (
        <Small look={look} projectId={node.projectId} />
      ) : (
        <div className="thumb-plain">
          <NodeIcon kind={node.kind} icon={node.icon} size={32} />
          {state}
        </div>
      )}
    </div>
  )
}

type CellStyle = CSSProperties & Record<'--fill' | '--ink', string | undefined>

function Small({ look, projectId }: { look: Look; projectId: TreeNode['projectId'] }) {
  switch (look.kind) {
    case 'doc':
      return (
        <div className="thumb-doc">
          {look.lines.map((l, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: read whole and drawn whole
            <p key={i} data-as={l.as}>
              {l.as === 'done' ? <AinaIcon name="check" /> : null}
              {l.text}
            </p>
          ))}
        </div>
      )
    case 'sheet':
      return (
        <div className="thumb-sheet" style={{ gridTemplateColumns: `repeat(${look.columns}, minmax(46px, 1fr))` }}>
          {look.cells.map((c) => {
            const style: CellStyle = {
              gridArea: `${c.row} / ${c.col} / span ${c.rows} / span ${c.cols}`,
              '--fill': c.background,
              '--ink': c.color,
            }
            return (
              <span
                key={`${c.row},${c.col}`}
                style={style}
                data-bold={c.bold}
                data-fill={c.background ? '' : undefined}
              >
                {c.bare ? <i /> : c.text}
              </span>
            )
          })}
        </div>
      )
    case 'app':
      return <img className="thumb-shot" src={look.picture} alt="" draggable={false} />
    case 'terminal':
      return <pre className="thumb-terminal">{look.lines.join('\n')}</pre>
    case 'browser':
      return look.picture ? (
        <img className="thumb-shot" src={look.picture} alt="" draggable={false} />
      ) : (
        <ul className="thumb-tabs">
          {look.tabs.map((t, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: read whole and drawn whole
            <li key={i}>
              {t.icon ? <SiteIcon src={`/api/browser/icon/${projectId}/${t.icon}`} /> : <AinaIcon name="global" />}
              <span>{t.title}</span>
            </li>
          ))}
        </ul>
      )
    case 'database':
      return (
        <ul className="thumb-rows">
          {look.rows.map((r) => (
            <li key={r.id}>
              <span>{r.name}</span>
              {r.tags.map((t) => (
                <em key={t}>{t}</em>
              ))}
            </li>
          ))}
        </ul>
      )
  }
}
