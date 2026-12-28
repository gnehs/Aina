import { database, me, type QueryOptions, type Row, useRows } from '@aina/sdk'
import {
  Button,
  ConfirmDialog,
  Dialog,
  DialogClose,
  EmptyState,
  Field,
  FilterBar,
  Form,
  IconButton,
  Inline,
  Input,
  List,
  ListItem,
  Loading,
  LoadMore,
  Notice,
  NumberStepper,
  Page,
  Select,
  Stack,
  Stat,
  Tile,
  type TileProps,
  toast,
} from '@aina/ui'
import { Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'

const library = 'nd_…'
const books = database(library).table('書')
const states = ['想讀', '在讀', '讀完']
// 左邊的色塊用顏色分狀態，掃過去就分得出來。
const colors: Record<string, TileProps['color']> = { 想讀: 'gray', 在讀: 'orange', 讀完: 'teal' }
const newestFirst: QueryOptions = { sort: [{ column: '讀完日', direction: 'desc' }], limit: 500 }

const today = () => new Date().toLocaleDateString('sv')

/** 寫入，失敗時回傳可以直接給人看的原因。 */
const tryTo = (write: Promise<unknown>): Promise<string | null> =>
  write.then(
    () => null,
    (e) => (e instanceof Error ? e.message : String(e)),
  )

function AddBook({ onAdded }: { onAdded: () => void }) {
  const [open, setOpen] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // 失敗時對話框不關，輸入的內容都留著。
  async function add(data: FormData) {
    const 名稱 = String(data.get('title')).trim()
    const 作者 = String(data.get('author')).trim() || null
    const failed = await tryTo(books.insert({ 名稱, 作者, 狀態: '想讀' }))
    setProblem(failed)
    if (failed) return
    setOpen(false)
    onAdded()
  }
  const button = (
    <Button variant="primary">
      <Plus />
      加一本
    </Button>
  )
  return (
    <Dialog trigger={button} title="加一本書" open={open} onOpenChange={setOpen} onClosed={() => setProblem(null)}>
      <Form onSubmit={add}>
        <Field label="書名">
          <Input name="title" required />
        </Field>
        <Field label="作者（可不填）">
          <Input name="author" />
        </Field>
        {problem && <Notice tone="danger">{problem}</Notice>}
        <Inline end>
          <DialogClose>取消</DialogClose>
          <Button type="submit" variant="primary">
            加入書單
          </Button>
        </Inline>
      </Form>
    </Dialog>
  )
}

function Book({ row, canWrite, onChanged }: { row: Row; canWrite: boolean; onChanged: () => void }) {
  const { 名稱, 作者, 狀態, 讀到第幾章, 讀完日 } = row.cells
  const name = String(名稱 ?? '沒有書名')
  const chapter = Number(讀到第幾章 ?? 0)
  const [busy, setBusy] = useState(false)
  async function save(write: Promise<unknown>) {
    setBusy(true)
    const failed = await tryTo(write)
    setBusy(false)
    if (failed) toast(failed, { type: 'error' })
    onChanged()
  }
  const move = (to: string) => save(books.update(row.rowId, { 狀態: to, 讀完日: to === '讀完' ? today() : null }))
  return (
    <ListItem
      icon={<Tile color={colors[String(狀態)] ?? 'gray'}>{name.slice(0, 1)}</Tile>}
      title={name}
      meta={[作者, 狀態 === '在讀' && `讀到第 ${chapter} 章`, 讀完日 && `${讀完日} 讀完`].filter(Boolean).join('・')}
      actions={
        canWrite ? (
          <>
            {狀態 === '在讀' && (
              <NumberStepper
                aria-label={`${name}讀到第幾章`}
                min={0}
                value={chapter}
                onSave={(n) => books.update(row.rowId, { 讀到第幾章: n })}
              />
            )}
            <Select
              aria-label={`${name}的狀態`}
              value={String(狀態 ?? '')}
              disabled={busy}
              onChange={(e) => void move(e.currentTarget.value)}
            >
              {!狀態 && <option value="">未設定</option>}
              {states.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
            <ConfirmDialog
              trigger={
                <IconButton label={`刪除${name}`} disabled={busy}>
                  <Trash2 />
                </IconButton>
              }
              title={`刪除「${name}」？`}
              confirm="刪除"
              danger
              onConfirm={() => void save(books.remove(row.rowId))}
            />
          </>
        ) : (
          狀態
        )
      }
    />
  )
}

export function App() {
  const { data, error, refresh } = useRows({ database: library, table: '書' }, newestFirst)
  const [canWrite, setCanWrite] = useState(false)
  const [state, setState] = useState<string | null>(null)
  const [count, setCount] = useState(50)
  useEffect(() => {
    void me().then((m) => setCanWrite(m.canWrite))
  }, [])
  // 先篩再切，篩選才不會漏掉還沒列出來的。
  const found = data?.rows.filter((row) => !state || row.cells['狀態'] === state) ?? []
  return (
    <Page title="我的書單" actions={canWrite && <AddBook onAdded={refresh} />}>
      <Stack>
        {error && <Notice tone="danger">{error.message}</Notice>}
        {!data && !error && <Loading />}
        {data?.total === 0 && <EmptyState title="還沒有書">{canWrite && '加入第一本想讀的書。'}</EmptyState>}
        {data && data.total > 0 && (
          <>
            <Stat
              main
              label="今年讀完"
              value={
                data.rows.filter((row) => String(row.cells['讀完日'] ?? '').startsWith(today().slice(0, 4))).length
              }
              format={(n) => `${n} 本`}
            />
            <FilterBar label="狀態" data={data} column="狀態" value={state} onChange={setState} />
            {found.length === 0 && <EmptyState title={`沒有${state}的書`} />}
            <List label="書單">
              {found.slice(0, count).map((row) => (
                <Book key={row.rowId} row={row} canWrite={canWrite} onChanged={refresh} />
              ))}
            </List>
            <LoadMore
              shown={Math.min(count, found.length)}
              total={found.length}
              onLoadMore={() => setCount(count + 50)}
            />
            {data.total > data.rows.length && (
              <Notice>
                全部有 {data.total} 本，這裡只找得到最近的 {data.rows.length} 本。
              </Notice>
            )}
          </>
        )}
      </Stack>
    </Page>
  )
}
