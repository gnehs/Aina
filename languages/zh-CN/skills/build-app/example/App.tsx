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
const books = database(library).table('书')
const states = ['想读', '在读', '读完']
// 左边的色块用颜色分状态，扫过去就分得出来。
const colors: Record<string, TileProps['color']> = { 想读: 'gray', 在读: 'orange', 读完: 'teal' }
const newestFirst: QueryOptions = { sort: [{ column: '读完日', direction: 'desc' }], limit: 500 }

const today = () => new Date().toLocaleDateString('sv')

/** 写入，失败时返回可以直接给人看的原因。 */
const tryTo = (write: Promise<unknown>): Promise<string | null> =>
  write.then(
    () => null,
    (e) => (e instanceof Error ? e.message : String(e)),
  )

function AddBook({ onAdded }: { onAdded: () => void }) {
  const [open, setOpen] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // 失败时对话框不关，输入的内容都留着。
  async function add(data: FormData) {
    const 名称 = String(data.get('title')).trim()
    const 作者 = String(data.get('author')).trim() || null
    const failed = await tryTo(books.insert({ 名称, 作者, 状态: '想读' }))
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
    <Dialog trigger={button} title="加一本书" open={open} onOpenChange={setOpen} onClosed={() => setProblem(null)}>
      <Form onSubmit={add}>
        <Field label="书名">
          <Input name="title" required />
        </Field>
        <Field label="作者（可不填）">
          <Input name="author" />
        </Field>
        {problem && <Notice tone="danger">{problem}</Notice>}
        <Inline end>
          <DialogClose>取消</DialogClose>
          <Button type="submit" variant="primary">
            加入书单
          </Button>
        </Inline>
      </Form>
    </Dialog>
  )
}

function Book({ row, canWrite, onChanged }: { row: Row; canWrite: boolean; onChanged: () => void }) {
  const { 名称, 作者, 状态, 读到第几章, 读完日 } = row.cells
  const name = String(名称 ?? '没有书名')
  const chapter = Number(读到第几章 ?? 0)
  const [busy, setBusy] = useState(false)
  async function save(write: Promise<unknown>) {
    setBusy(true)
    const failed = await tryTo(write)
    setBusy(false)
    if (failed) toast(failed, { type: 'error' })
    onChanged()
  }
  const move = (to: string) => save(books.update(row.rowId, { 状态: to, 读完日: to === '读完' ? today() : null }))
  return (
    <ListItem
      icon={<Tile color={colors[String(状态)] ?? 'gray'}>{name.slice(0, 1)}</Tile>}
      title={name}
      meta={[作者, 状态 === '在读' && `读到第 ${chapter} 章`, 读完日 && `${读完日} 读完`].filter(Boolean).join('・')}
      actions={
        canWrite ? (
          <>
            {状态 === '在读' && (
              <NumberStepper
                aria-label={`${name}读到第几章`}
                min={0}
                value={chapter}
                onSave={(n) => books.update(row.rowId, { 读到第几章: n })}
              />
            )}
            <Select
              aria-label={`${name}的状态`}
              value={String(状态 ?? '')}
              disabled={busy}
              onChange={(e) => void move(e.currentTarget.value)}
            >
              {!状态 && <option value="">未设置</option>}
              {states.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
            <ConfirmDialog
              trigger={
                <IconButton label={`删除${name}`} disabled={busy}>
                  <Trash2 />
                </IconButton>
              }
              title={`删除“${name}”？`}
              confirm="删除"
              danger
              onConfirm={() => void save(books.remove(row.rowId))}
            />
          </>
        ) : (
          状态
        )
      }
    />
  )
}

export function App() {
  const { data, error, refresh } = useRows({ database: library, table: '书' }, newestFirst)
  const [canWrite, setCanWrite] = useState(false)
  const [state, setState] = useState<string | null>(null)
  const [count, setCount] = useState(50)
  useEffect(() => {
    void me().then((m) => setCanWrite(m.canWrite))
  }, [])
  // 先筛再切，筛选才不会漏掉还没列出来的。
  const found = data?.rows.filter((row) => !state || row.cells['状态'] === state) ?? []
  return (
    <Page title="我的书单" actions={canWrite && <AddBook onAdded={refresh} />}>
      <Stack>
        {error && <Notice tone="danger">{error.message}</Notice>}
        {!data && !error && <Loading />}
        {data?.total === 0 && <EmptyState title="还没有书">{canWrite && '加入第一本想读的书。'}</EmptyState>}
        {data && data.total > 0 && (
          <>
            <Stat
              main
              label="今年读完"
              value={
                data.rows.filter((row) => String(row.cells['读完日'] ?? '').startsWith(today().slice(0, 4))).length
              }
              format={(n) => `${n} 本`}
            />
            <FilterBar label="状态" data={data} column="状态" value={state} onChange={setState} />
            {found.length === 0 && <EmptyState title={`没有${state}的书`} />}
            <List label="书单">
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
                全部有 {data.total} 本，这里只找得到最近的 {data.rows.length} 本。
              </Notice>
            )}
          </>
        )}
      </Stack>
    </Page>
  )
}
