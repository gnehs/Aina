import { Fragment, type ReactNode, useEffect, useRef } from 'react'

/** 只認提案文件用到的寫法：小標題、清單、粗體和連結。 */
export function Markdown({ text }: { text: string }) {
  // 視窗打開時焦點會跳到第一個連結，把內容捲到中間；改成從頭看起
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      top.current?.focus({ preventScroll: true })
      for (let el = top.current?.parentElement; el; el = el.parentElement) {
        el.scrollTop = 0
        if (el.tagName === 'DIALOG' || el.getAttribute('role') === 'dialog') break
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [])
  const out: ReactNode[] = []
  let items: string[] = []
  const flush = () => {
    if (!items.length) return
    out.push(
      <ul key={out.length}>
        {items.map((item, i) => (
          <li key={i}>{inline(item)}</li>
        ))}
      </ul>,
    )
    items = []
  }
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    const bullet = /^[*-]\s+(.*)$/.exec(line)
    if (bullet) {
      items.push(bullet[1] ?? '')
      continue
    }
    flush()
    const title = /^#{3,}\s+(.*)$/.exec(line)
    if (title) out.push(<h3 key={out.length}>{inline(title[1] ?? '')}</h3>)
    else if (line) out.push(<p key={out.length}>{inline(line)}</p>)
  }
  flush()
  return (
    <div className="md" ref={top} tabIndex={-1}>
      {out}
    </div>
  )
}

function inline(s: string): ReactNode[] {
  return s.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/).map((part, i) => {
    const bold = /^\*\*(.+)\*\*$/.exec(part)
    if (bold) return <strong key={i}>{bold[1]}</strong>
    const link = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(part)
    if (link)
      return (
        <a key={i} href={link[2]} target="_blank" rel="noreferrer">
          {link[1]}
        </a>
      )
    return <Fragment key={i}>{part}</Fragment>
  })
}
