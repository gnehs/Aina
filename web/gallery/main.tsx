import '@aina/ui/base.css'
import '@aina/ui/Field.css'
import '../src/styles/index.css'
import './gallery.css'
import { Button, EmptyState, List, ListItem, Section, Select } from '@aina/ui'
import { toast } from '@ui-sdk/react/toast'
import { type ReactNode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ActorAvatar,
  AgentAvatar,
  AiTag,
  Ask,
  Fold,
  GuestAgentAvatar,
  Note,
  PersonAvatar,
  SearchIcon,
  SettingRow,
  StrangerAvatar,
  SwitchRow,
  Waiting,
} from '../src/ui/parts'
import { agentArt } from '../src/ui/parts/avatar-art'
import { Toasts } from '../src/ui/Toasts'

const ann = { id: 'usr_01ann', name: '小安' }
const zhe = { id: 'usr_02zhe', name: '阿哲' }
const people = [ann, zhe, { id: 'usr_03', name: '美玲' }, { id: 'usr_04', name: 'Joe' }, { id: 'usr_05', name: '3號' }]
const momo = { id: 'agt_v', name: 'Momo', owner: ann }

/** Pictures that are hard to frame: all white, all black, and one that does not load. */
const flat = (fill: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="${fill}"/></svg>`)}`

/** One id for each way leaves stand and are turned, found by trying ids in order. */
const everyArt = (() => {
  const found = new Map<string, string>()
  for (let i = 0; i < 4000; i++) {
    const id = `agt_${i}`
    const { arrangement, turn } = agentArt(id)
    const key = `${JSON.stringify(arrangement)}${turn}`
    if (!found.has(key)) found.set(key, id)
  }
  return [...found].toSorted(([a], [b]) => a.localeCompare(b)).map(([, id]) => id)
})()

const On = ({ on, children }: { on: string; children: ReactNode }) => (
  <div className="on" data-aina-on={on}>
    {children}
  </div>
)

function Avatars() {
  return (
    <>
      <Section title="大小：20 到 27 只有灰框，28 以上放主人">
        {['paper', 'side', 'raised', 'leaf'].map((on) => (
          <On key={on} on={on}>
            {[20, 24, 28, 32, 40, 56, 64].map((size) => (
              <span key={size} className="pair">
                <PersonAvatar person={zhe} size={size} />
                <AgentAvatar agent={momo} size={size} />
              </span>
            ))}
          </On>
        ))}
      </Section>
      <Section title="AI 夥伴的每種葉序，40 和 20">
        <div className="many">
          {everyArt.map((id) => (
            <span key={id} className="pair">
              <GuestAgentAvatar id={id} size={40} />
              <GuestAgentAvatar id={id} size={20} />
            </span>
          ))}
        </div>
      </Section>
      <Section title="人、互疊、上傳的圖、讀不到的圖、訪客看到的">
        <On on="paper">
          {people.map((p) => (
            <PersonAvatar key={p.id} person={p} size={36} />
          ))}
          <span className="avatars">
            {people.slice(0, 3).map((p) => (
              <PersonAvatar key={p.id} person={p} size={28} />
            ))}
            <AgentAvatar agent={momo} size={28} />
          </span>
          <PersonAvatar person={{ ...ann, image: flat('#ffffff') }} size={40} />
          <PersonAvatar person={{ ...ann, image: flat('#000000') }} size={40} />
          <AgentAvatar
            agent={{ ...momo, image: flat('#000000'), owner: { ...ann, image: flat('#f3a6b4') } }}
            size={40}
          />
          <AgentAvatar agent={{ ...momo, image: './none.webp' }} size={40} />
          <GuestAgentAvatar id="agt_9" size={40} />
          <StrangerAvatar asks={ann} />
          <ActorAvatar actor={{ kind: 'automation', source: 'cron', authorizedBy: ann.id }} />
        </On>
      </Section>
    </>
  )
}

function Agents() {
  return (
    <>
      <Section title="請你決定">
        <Ask
          avatar={<AgentAvatar agent={momo} size={44} beside />}
          title="Momo 想讓「今天」上線"
          actions={
            <>
              <Button variant="primary">上線</Button>
              <Button>先看看</Button>
            </>
          }
        >
          今天的行程可以打勾了，請你看過再上線。
        </Ask>
      </Section>
      <Section title="葉脈和旁註">
        <div className="touched">
          <p data-vein="new">晚餐後走到梅田看夜景，從道頓堀搭地鐵約 10 分鐘。展望台開到 22:30，21:30 以前要入場。</p>
          <Note
            avatar={<AgentAvatar agent={momo} size={32} beside />}
            who="Momo"
            when="10 分鐘前"
            actions={
              <>
                <Button small variant="ghost">
                  撤銷
                </Button>
                <Button small variant="ghost">
                  看修改
                </Button>
              </>
            }
          >
            你說想看夜景，第四天晚上加上梅田
          </Note>
        </div>
      </Section>
      <Section title="通知">
        <div className="on" data-aina-on="paper">
          <Button
            onClick={() => toast('已刪除「午餐」', { type: 'success', duration: 8000, action: { label: '復原' } })}
          >
            能復原的
          </Button>
          <Button
            onClick={() =>
              toast('存不進去', {
                type: 'error',
                duration: Number.POSITIVE_INFINITY,
                description: '網路斷了，連上後會再試一次。',
              })
            }
          >
            錯誤
          </Button>
          <Button
            onClick={() =>
              toast('Momo 請你幫忙', {
                data: <AgentAvatar agent={momo} size={28} beside />,
                description: '登入訂房網站',
                action: { label: '去看看' },
              })
            }
          >
            AI 夥伴的
          </Button>
        </div>
      </Section>
    </>
  )
}

function Rows() {
  const [on, setOn] = useState(true)
  return (
    <>
      <Section title="清單列">
        <List label="成員">
          <ListItem icon={<PersonAvatar person={ann} size={36} beside />} title="小安" meta="ann · 擁有者" />
          <ListItem
            icon={<AgentAvatar agent={momo} size={32} beside />}
            title={
              <>
                Momo <AiTag />
              </>
            }
            meta="小安的 AI 夥伴 · 開發"
            onClick={() => {}}
            actions={<Button small>移除</Button>}
          />
        </List>
      </Section>
      <Section title="設定列">
        <SettingRow title="專案名稱" hint="所有成員都會看到">
          {(tied) => <input {...tied} className="aina-input" defaultValue="旅行安排" />}
        </SettingRow>
        <SettingRow title="給誰看">
          {(tied) => (
            <Select {...tied}>
              <option>只有成員</option>
              <option>知道連結的人</option>
            </Select>
          )}
        </SettingRow>
        <SwitchRow title="讓 AI 夥伴用瀏覽器" hint="開啟後，它能在這個專案裡打開網頁" checked={on} onChange={setOn} />
        <SwitchRow title="伺服器沒有開放" hint="管理員關掉了" checked={false} onChange={() => {}} disabled />
        <SettingRow title="登出其他裝置" hint="這台裝置不會登出">
          {({ id: _, ...tied }) => <Button {...tied}>登出</Button>}
        </SettingRow>
      </Section>
      <Section title="空狀態">
        <EmptyState title="還沒有檔案" action={<Button variant="primary">上傳</Button>} />
      </Section>
      <Section title="收起來的一段">
        <Fold title="最近的修改" count={12}>
          <p className="muted">Momo 改了「第四天晚上」</p>
        </Fold>
        <Fold title="還原點" open>
          <p className="muted">今天 09:00</p>
        </Fold>
      </Section>
      <Section title="載入中">
        <Waiting count={3} />
        <br />
        <Waiting of="text" count={4} />
        <br />
        <Waiting of="cards" count={3} />
      </Section>
      <Section title="自己畫的圖示">
        <SearchIcon /> <SearchIcon size={18} /> <SearchIcon size={24} />
      </Section>
    </>
  )
}

const pages = { avatars: Avatars, agents: Agents, rows: Rows } as const
const names = { avatars: '頭貼', agents: 'AI 夥伴', rows: '列和狀態' } as const
type At = keyof typeof pages
const isPage = (at: string): at is At => at in pages

function Gallery() {
  const [at, setAt] = useState<At>(() => {
    const asked = location.hash.slice(1)
    return isPage(asked) ? asked : 'avatars'
  })
  const Body = pages[at]
  return (
    <main className="gallery">
      <h1>Aina 自己的元件</h1>
      <nav>
        {Object.entries(names).map(([id, name]) => (
          <Button
            key={id}
            small
            variant={id === at ? 'default' : 'ghost'}
            aria-current={id === at ? 'page' : undefined}
            onClick={() => {
              history.replaceState(null, '', `#${id}`)
              if (isPage(id)) setAt(id)
            }}
          >
            {name}
          </Button>
        ))}
      </nav>
      <Body />
      <Toasts />
    </main>
  )
}

const root = document.getElementById('root')
if (root) createRoot(root).render(<Gallery />)
