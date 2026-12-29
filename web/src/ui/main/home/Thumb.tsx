import './thumb.css'
import { AinaIcon } from '@aina/ui'
import { type CSSProperties, useEffect, useRef, useState } from 'react'
import type { TreeNode } from '../../../domain'
import { text } from '../../../text'
import { NodeIcon } from '../../icons'
import { type Look, lookKept, readApp, readLook } from './read'

/** A little before it is scrolled to. */
const NEAR = '160px'

/**
 * The inside of a page's frame: its real content in small, read once the frame is on the screen, and its icon
 * until then and whenever there is nothing to read. Only for the eye: the link around it says what it is, and
 * gets from here whether an app is live.
 */
export default function Thumb({
  node,
  stamp,
  say,
}: {
  node: TreeNode
  stamp: string
  say: (standing: string) => void
}) {
  const frame = useRef<HTMLDivElement>(null)
  const [look, setLook] = useState<Look | null>(() => lookKept(node))
  const [seen, setSeen] = useState(false)

  useEffect(() => {
    if (!frame.current) return
    const watch = new IntersectionObserver(([e]) => e?.isIntersecting && setSeen(true), { rootMargin: NEAR })
    watch.observe(frame.current)
    return () => watch.disconnect()
  }, [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: the node is read again when the project moved on, not when its object did
  useEffect(() => {
    if (!seen || node.pending) return
    let live = true
    void readLook(node, stamp, () => live).then((next) => live && setLook(next))
    if (node.kind === 'app')
      void readApp(node, stamp).then((app) => {
        if (!live || !app) return
        const { notLive, takenDown } = text.app.standing
        say(app.live ? text.app.live : app.versions.some((v) => v.published) ? takenDown : notLive)
      })
    return () => {
      live = false
    }
  }, [seen, node.id, node.pending, stamp])

  return (
    <div ref={frame} className="thumb-inside">
      {look ? (
        <Small look={look} />
      ) : (
        <div className="thumb-plain">
          <NodeIcon kind={node.kind} icon={node.icon} size={32} />
        </div>
      )}
    </div>
  )
}

type CellStyle = CSSProperties & Record<'--fill' | '--ink', string | undefined>

function Small({ look }: { look: Look }) {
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
    case 'cover':
      return (
        <img className="thumb-cover" src={look.picture} style={{ background: look.ground }} alt="" draggable={false} />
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
